import { EventEmitter } from "node:events";
import { ChangeNotificationService, ControllerBehavior, ServerNode, type ClientNode } from "@matter/main";
import { Thermostat } from "@matter/main/clusters/thermostat";
import { Write, WriteResult } from "@matter/main/protocol";
import { ManualPairingCodeCodec, QrPairingCodeCodec } from "@matter/main/types";
import { controllerClusters, type ControlAction, type PeerEndpoint } from "./controllerMapping.js";

export interface PeerSnapshot { id: string; connected: boolean; endpoints: PeerEndpoint[] }

/** An injectable boundary around the real Matter network, also used by service tests. */
export interface ControllerAdapter extends EventEmitter {
  start(): Promise<void>;
  stop(): Promise<void>;
  peers(): PeerSnapshot[];
  commission(id: string, pairingCode: string): Promise<void>;
  remove(id: string): Promise<void>;
  command(id: string, endpoint: number, action: ControlAction): Promise<void>;
}

export class MatterControllerAdapter extends EventEmitter implements ControllerAdapter {
  private node?: ServerNode;
  private readonly connected = new Set<string>();
  private readonly watched = new Set<string>();
  private updateTimer?: ReturnType<typeof setTimeout>;

  async start(): Promise<void> {
    // Separate persisted identity/fabric; resetting the bridge cannot remove these peers.
    this.node = await ServerNode.create({
      id: "wb-matter-controller",
      network: { port: 0, ble: false },
      commissioning: { enabled: false },
    });
    this.node.behaviors.require(ControllerBehavior, { adminFabricLabel: "Wiren Board", ble: false });
    await this.node.act(agent => agent.load(ControllerBehavior));
    this.node.env.get(ChangeNotificationService).change.on(() => this.scheduleUpdate());
    this.node.peers.added.on(peer => this.watch(peer));
    for (const peer of this.node.peers) this.watch(peer);
    await this.node.start();
  }

  private watch(peer: ClientNode): void {
    if (this.watched.has(peer.id)) return;
    this.watched.add(peer.id);
    peer.events.network.subscriptionStatusChanged.on(active => {
      if (active) this.connected.add(peer.id); else this.connected.delete(peer.id);
      this.scheduleUpdate();
    });
    peer.events.network.subscriptionAlive.on(() => {
      this.connected.add(peer.id);
      this.scheduleUpdate();
    });
  }

  private scheduleUpdate(): void {
    if (this.updateTimer) return;
    this.updateTimer = setTimeout(() => {
      this.updateTimer = undefined;
      this.emit("change");
    }, 50);
  }

  peers(): PeerSnapshot[] {
    if (!this.node) return [];
    return [...this.node.peers].filter(peer => peer.lifecycle.isCommissioned).map(peer => ({
      id: peer.id, connected: this.connected.has(peer.id),
      endpoints: [...peer.endpoints].filter(endpoint => endpoint.number !== 0).map(endpoint => {
        const state: PeerEndpoint["state"] = {};
        const commands: PeerEndpoint["commands"] = {};
        for (const cluster of controllerClusters) {
          const values = endpoint.maybeStateOf(cluster);
          if (!values) continue;
          state[cluster] = { ...values };
          const behavior = endpoint.behaviors.supported[cluster];
          commands[cluster] = behavior ? [...endpoint.behaviors.elementsOf(behavior).commands] : [];
        }
        return { number: endpoint.number, state, commands };
      }),
    }));
  }

  async commission(id: string, pairingCode: string): Promise<void> {
    if (!this.node) throw new Error("Matter-контроллер не запущен");
    // The SDK's pairingCode option accepts manual codes only in 0.17.9.
    // Decode QR separately and retain the discriminator for targeted IP discovery.
    if (pairingCode.startsWith("MT:")) {
      const payloads = QrPairingCodeCodec.decode(pairingCode);
      if (payloads.length !== 1) throw new Error("Требуется код одного Matter-устройства");
      const { passcode, discriminator } = payloads[0];
      await this.node.peers.commission({ id, passcode, discriminator, autoSubscribe: true });
    } else {
      const { passcode, shortDiscriminator } = ManualPairingCodeCodec.decode(pairingCode);
      await this.node.peers.commission({ id, passcode, shortDiscriminator, autoSubscribe: true });
    }
    this.emit("change");
  }

  private peer(id: string): ClientNode {
    const peer = this.node?.peers.get(id);
    if (!peer?.lifecycle.isCommissioned) throw new Error("Matter-устройство не найдено");
    return peer;
  }

  async command(id: string, endpointNumber: number, action: ControlAction): Promise<void> {
    const peer = this.peer(id);
    const endpoint = peer.endpoints.for(endpointNumber);
    if ("command" in action) {
      await endpoint.commandsOf(action.cluster)[action.command](Object.keys(action.args).length ? action.args : undefined);
    } else {
      // Write directly to the peer: do not put an unconfirmed value in the client cache.
      const result = await peer.interaction.write(Write(Write.Attribute({
        endpoint: endpoint.number, cluster: Thermostat.Complete,
        attributes: [action.attribute === "systemMode" ? "systemMode" : "occupiedHeatingSetpoint"], value: action.value,
      })));
      WriteResult.assertSuccess(result);
    }
    // A successful command is not a state confirmation. Read the actual attribute values.
    await endpoint.get();
    this.emit("change");
  }

  async remove(id: string): Promise<void> {
    await this.peer(id).decommission();
    this.connected.delete(id);
    this.watched.delete(id);
    this.emit("change");
  }

  async stop(): Promise<void> {
    await this.node?.close();
    this.node = undefined;
    clearTimeout(this.updateTimer);
    this.connected.clear();
    this.watched.clear();
  }
}

/** Physical Matter peers are independent of the WB → Matter draft and endpoint registry. */
export interface ControllerControl {
  id: string;
  endpoint: number;
  name: string;
  type: "switch" | "range" | "value" | "rgb";
  readonly: boolean;
  reachable: boolean;
  value?: string;
  min?: number;
  max?: number;
  units?: string;
  choices?: Record<string, string>;
  stateTopic: string;
  commandTopic?: string;
  error?: string;
}

export interface ControllerDevice {
  id: string;
  name: string;
  mqttId: string;
  connected: boolean;
  controls: ControllerControl[];
}

export interface ControllerSnapshot {
  started: boolean;
  busy: boolean;
  error?: string;
  devices: ControllerDevice[];
}

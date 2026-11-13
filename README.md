# WB Matter Bridge

Matter Bridge для Wiren Board 8. Устройства создаются вручную в web-интерфейсе, а каждый Matter-атрибут связывается со своим MQTT state topic и, при необходимости, command topic.

MQTT discovery служит только каталогом: наличие control в `/devices/#` не создаёт endpoint автоматически.

Раздел **«Сторонние Matter»** работает в обратном направлении: подключает физические Matter-устройства и создаёт для них виртуальные устройства Wiren Board с MQTT-каналами.

## Запуск на Wiren Board 8

Требуются Docker и Compose. Matter использует IPv6, multicast DNS и UDP, поэтому контейнер запускается в host network без BLE и без privileged-режима.

```sh
mkdir -p data
cp examples/config.json data/config.json
chown -R 1000:1000 data
docker compose up -d --build
```

Откройте `http://<адрес-WB>:8787`. Для первой настройки Matter перейдите в «Подключение Matter» и отсканируйте QR-код в Apple Home, Google Home или Home Assistant.

Сервис создаёт в примонтированном каталоге:

- `data/config.json` — настройки MQTT, ревизия и применённые устройства;
- `data/runtime/endpoint-registry.json` — постоянные endpoint ID и tombstones;
- `data/runtime/matter/` — Matter fabrics, ключи и commissioning state.
- `data/runtime/controller-devices.json` — названия сторонних устройств и журнал их MQTT-топиков для восстановления/удаления.

Не монтируйте только `config.json`: атомарное сохранение требует доступа на запись ко всему каталогу `data`.

## Сторонние Matter-устройства → Wiren Board

1. Подключите устройство к локальной сети через приложение производителя. Для Matter over Thread требуется уже настроенный Thread Border Router; BLE и выдача Wi-Fi/Thread credentials здесь не реализованы.
2. Откройте окно подключения устройства. Если оно уже подключено к Apple Home, Google Home или другому контроллеру, используйте его функцию совместного доступа и новый код подключения.
3. В разделе «Сторонние Matter» задайте название и введите ручной код либо текст QR-кода `MT:…`. Подключение может занять несколько минут.
4. После подключения устройство появится в этом разделе и в интерфейсе WB. Управлять можно из обоих интерфейсов или публикацией MQTT-команд.

Каждому подключённому Matter node соответствует одно виртуальное WB-устройство `matter_<постоянный-id>`. Его endpoints объединяются в каналы с префиксами `ep1_`, `ep2_` и т. д. Название можно менять без изменения топиков. Произвольные и специфичные для производителя clusters не экспортируются.

| Канал | Значения | Управление |
| --- | --- | --- |
| `epN_on_off` | `0` / `1` | Включение / выключение света и розеток |
| `epN_level` | 0–100 % | Яркость |
| `epN_rgb` | `R;G;B`, 0–255 | Цвет через XY или Hue/Saturation; яркость задаётся отдельно |
| `epN_color_temperature` | mired, пределы устройства | Цветовая температура |
| `epN_temperature`, `epN_humidity` | °C / % | Только чтение |
| `epN_occupancy`, `epN_contact` | `0` / `1` | Только чтение; значение контакта передаётся как сообщает устройство |
| `epN_local_temperature` | °C | Только чтение |
| `epN_heating_setpoint` | °C, пределы устройства | Уставка отопления |
| `epN_system_mode` | `0` / `4` | Off / Heat, если устройство объявляет поддержку отопления |
| `epN_current_position`, `epN_target_position` | 0–100 %; 0 — открыто | Чтение текущего / управление заданным положением штор |

Канал создаётся только при наличии соответствующего атрибута. Командные каналы света/штор доступны при наличии команды на устройстве. Если поддерживаемых каналов нет, устройство остаётся в списке с пояснением.

Пример топиков (по [Wiren Board MQTT Conventions](https://github.com/wirenboard/conventions)):

```text
/devices/matter_<id>/meta                         # retained JSON: driver, title
/devices/matter_<id>/meta/error                   # ошибка связи
/devices/matter_<id>/controls/ep1_on_off/meta      # retained JSON: type, readonly, title
/devices/matter_<id>/controls/ep1_on_off           # retained подтверждённое значение
/devices/matter_<id>/controls/ep1_on_off/on        # команда: 0 или 1, retain=false
/devices/matter_<id>/controls/ep1_on_off/meta/error
```

Метаданные и состояния публикуются с QoS 1 / retain=true. В `/on` отправляйте команды с retain=false; retained-сообщения, полученные при подписке, игнорируются. Команда не меняет отображаемое состояние сама по себе: контроллер читает его с устройства и получает дальнейшие изменения по подписке. При потере связи сохраняется последнее известное значение и выставляется ошибка `r`; неуспешная запись отмечается `w`. После переподключения MQTT метаданные и значения публикуются заново.

Подключение, переименование, управление и подтверждённое удаление выполняются сразу, независимо от draft/apply устройств моста. Удаление снимает только fabric этого контроллера и очищает retained-топики; при недоступном MQTT очистка сохраняется в журнале и выполняется при восстановлении связи. Для удаления само Matter-устройство должно быть доступно; принудительное локальное удаление не предусмотрено.

Контроллер имеет отдельную persisted identity `wb-matter-controller` внутри `runtime/matter/` и использует автоматически выделенный UDP-порт. Сброс Matter-моста в разделе «Подключение Matter» его не затрагивает. Коды подключения не сохраняются в реестре и не возвращаются API. Сохраните весь каталог `data` при переносе или обновлении.

API: `GET/POST /api/v1/controller/devices`, `PUT/DELETE /api/v1/controller/devices/:id`, `POST /api/v1/controller/devices/:id/controls/:control` с `{ "value": "1" }`. Создание принимает `{ "name": "Лампа", "pairingCode": "…" }`, переименование — `{ "name": "…" }`. Те же проверки Origin и Content-Type, что у остальных mutations, действуют и здесь.

## Модель binding

Пример управляемого атрибута:

```json
{
  "stateTopic": "/devices/wb-mr6c_1/controls/K1",
  "commandTopic": "/devices/wb-mr6c_1/controls/K1/on",
  "valueType": "boolean",
  "converter": {
    "trueValue": "1",
    "falseValue": "0",
    "invert": false
  }
}
```

Команда Matter публикуется с QoS 1 и `retain=false`. Атрибут считается подтверждённым только после сообщения в `stateTopic`.

Поддерживаются on/off, dimmable и RGB/CCT lights, outlet/relay, temperature/humidity/occupancy/contact sensors, composed environment sensor, heating thermostat и window covering.

## Конфигурация MQTT

Параметры broker редактируются только в `data/config.json` и применяются после перезапуска контейнера:

```json
{
  "url": "mqtts://broker.example:8883",
  "clientId": "wb-matter-bridge",
  "username": "bridge",
  "password": "secret",
  "caFile": "/data/certs/ca.pem",
  "certFile": "/data/certs/client.pem",
  "keyFile": "/data/certs/client.key",
  "rejectUnauthorized": true
}
```

UI не возвращает пароль через API. Ограничьте права `config.json`, так как пароль хранится в нём без шифрования.

## Разработка

```sh
npm install
# Терминал 1: API и Matter на 8787
npm run dev
# Терминал 2: Vite UI на 5173 с proxy к API
npm run dev:web
```

В development-режиме UI открывается на `http://localhost:5173`, а production UI и API — на `8787`. Команда `npm run dev` использует локальный каталог `./data`.

Проверки:

```sh
npm run typecheck
npm test
npm run build
docker compose config --quiet
# Локальный Matter protocol smoke; сначала build, нужны IPv6/mDNS и сетевые сокеты
node scripts/controller-smoke.mjs
node scripts/controller-smoke.mjs --manual
```

REST API имеет префикс `/api/v1`. Основные endpoints: `/devices`, `/mqtt/topics`, `/config/validate`, `/config/apply`, `/matter/commissioning`, `/events`. JSON Schema доступна по `/api/v1/schema/config`, формы типов — по `/api/v1/device-types`.

## Ограничения v1

- Целевая платформа — WB 8 (`linux/arm64`).
- UI рассчитан на доверенную локальную сеть и не имеет встроенной авторизации.
- Используется тестовый Matter Vendor ID; продукт не сертифицирован CSA.
- После commissioning второй fabric следует добавлять через уже подключённый Matter-контроллер.
- `controller-smoke.mjs` проверяет реальное Matter-подключение к программному устройству, команды, подписки, восстановление fabric и удаление; MQTT sink в нём имитируется. Проверка физических устройств и полного пути через Mosquitto/Web UI Wiren Board выполняется отдельно в локальной сети.
- При аварийном завершении процесса retained-значения могут оставаться в брокере до следующего запуска. При штатной остановке контроллер выставляет ошибки связи для своих виртуальных устройств.

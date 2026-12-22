# AURORA — Wearable Health Band & Autonomous Escort Rover

I built **AURORA** as a personal safety and health-monitoring system made of three parts talking locally in real time without needing internet or cloud servers:

1. **Wearable Band (`ESP32-C3`)** — tracks heart rate, SpO2, orientation-independent fall detection, and a 3-second hold manual SOS touch button, sending packets directly over **ESP-NOW**.
2. **Escort Rover (`ESP32`)** — receives the band's ESP-NOW packets on Channel 1, hosts its own Wi-Fi hotspot (`Aurora_AC621`) + WebSocket server (`ws://192.168.4.1:81`), avoids obstacles using a VL53L0X laser + side IR sensors, and monitors flame & air quality (MQ-135).
3. **AURORA Android App (`React + Capacitor`)** — connects straight to the rover over local Wi-Fi, shows live vitals & radar clearance, toggles autonomous patrol or manual D-pad control, and auto-dials an editable emergency helpline with speakerphone voice alerts if SOS triggers.

![Hardware Architecture & Wiring Diagram](hardware/aurora_circuit_diagram.png)

- **Live Web App Demo (Simulated Data):** https://aurora-escort-demo.vercel.app/?demo=1
- **Android APKs:** [aurora-universal.apk](releases/aurora-universal.apk) *(all phones)* • [aurora-armeabi-v7a.apk](releases/aurora-armeabi-v7a.apk) *(32-bit ARM / Poco C31)*

---

## Repository Structure
- `firmware/` — ESP32 rover and ESP32-C3 band firmware
- `app/` — React + Capacitor Android app source and build
- `hardware/` — wiring diagrams and circuit schematics
- `releases/` — APK and build artifacts
- `test-log.md` — verified checks and NOT YET MEASURED metrics
- `CHANGELOG.md` — version history
- `BOM.pdf` — component bill of materials

---

## How Everything Talks

- **Band → Rover:** `ESP-NOW` on **Channel 1** (`5-byte` packed struct: `hr`, `spo2`, `fall`) with delivery ACK checking so the band knows whether the rover is actually receiving.
- **Rover ↔ Phone App:** Rover runs `WIFI_AP_STA` (`Aurora_AC621`, password in firmware) and serves JSON telemetry over WebSocket at `ws://192.168.4.1:81`.
- **Android Local Wi-Fi Fix:** Because the rover AP has no internet, Android normally drops or bypasses it over mobile data. `MainActivity.java` binds the app process to `TRANSPORT_WIFI`, and `RoverWifiPlugin.java` uses `WifiNetworkSpecifier` (or opens Wi-Fi Settings as fallback).

---

## Hardware & Pinouts

### 1. Wearable Band (`ESP32-C3`)
- **I2C Bus (`GPIO 6 = SDA`, `GPIO 7 = SCL`)** with external `2.2kΩ` pull-up resistors to `3.3V`
  - **MAX30100 (`0x57`):** `VIN -> 5V`, `GND -> GND`
  - **MPU6050 (`0x68`):** `VCC -> 3.3V`, `GND -> GND`
- **TTP223 Touch SOS (`GPIO 5`):** `VCC -> 3.3V`, `GND -> GND`, `I/O -> GPIO 5` *(hold 3s to trigger manual SOS)*

### 2. Escort Rover (`ESP32` + `L298N`)
- **Motors (`L298N`, ENA & ENB jumpers removed):**
  - `ENA -> GPIO 13`, `IN1 -> GPIO 12`, `IN2 -> GPIO 27` *(Left motor)*
  - `IN3 -> GPIO 32`, `IN4 -> GPIO 26`, `ENB -> GPIO 25` *(Right motor)*
- **VL53L0X ToF Laser (`0x29`):** `SDA -> GPIO 18`, `SCL -> GPIO 19` (`3.3V`)
- **IR Obstacle Sensors:** `Left -> GPIO 35`, `Right -> GPIO 34` (`3.3V`)
- **Flame Sensor (`A0`):** `GPIO 39 / SN` (`VCC` on `3.3V`)
- **MQ-135 Air Quality (`A0`):** `VCC -> Buck 5V`, `A0 -> 1kΩ / 2kΩ voltage divider -> GPIO 33`
- **Active Buzzer:** `+ -> GPIO 4`, `- -> GND`

---

## Stuff I Ran Into & Fixed While Building

A few real hardware quirks I had to solve along the way (sharing in case someone else uses the same parts):

- **Green RCWL-0530 MAX30100 I2C voltage drop:** The module's internal pull-ups pull SDA/SCL to `1.8V`, which dragged the whole bus to ~`2.2V` and hid both `0x57` and `0x68`. Adding external pull-ups to `3.3V` on `GPIO 6/7` brought both sensors back without desoldering SMD resistors.
- **ESP32-C3 SuperMini ESP-NOW drops:** High TX power (`17 dBm`) caused the tiny onboard regulator/antenna on the C3 SuperMini to lose ACKs (`No ACK`). Capping C3 TX power at `WIFI_POWER_8_5dBm`, disabling Wi-Fi sleep, and locking Channel 1 after `esp_now_init()` fixed it.
- **Motor brownouts & uneven wheel speed:** Added soft-start PWM ramping so L298N inrush didn't reset the ESP32, kept emergency `130 mm` stops instant, and added a `+22` PWM trim on the stiffer right gearbox so it drives straight.
- **False alarms on startup:** Added boot-time baseline calibration on the flame sensor and MQ-135, plus a 4-second settle window on the MPU6050 and TTP223 so powering on or picking up the band doesn't immediately set off SOS.

---

## Getting Started

### Flashing Firmware (Arduino IDE)
1. Install required libraries:
   - **Rover:** `WebSockets` (Markus Sattler), `Adafruit_VL53L0X`
   - **Band:** `MAX30100lib` (`MAX30100_PulseOximeter.h`)
2. Set `ROVER_MAC` in `firmware/aurora_c3_band/aurora_c3_band.ino` to your rover's STA MAC address.
3. On **ESP32-C3**, enable **Tools → USB CDC On Boot → Enabled** to read Serial Monitor (`115200` baud).

### Building the Android App
```bash
cd app
npm install
npm run build
npx cap sync android
cd android
./gradlew assembleDebug
```
Debug APK (`universal`) output to `app/android/app/build/outputs/apk/debug/`.

---

## Notes on Emergency Auto-Call
On SOS (`fall` or manual 3s hold), the app gives a 5-second cancel countdown before calling the saved helpline number directly via Android `ACTION_CALL`, turns on speakerphone, and reads the alert + vitals aloud via `TextToSpeech` after a configurable ring delay. *(Standard Android restricts injecting audio straight into cellular call uplink, so speakerphone + TTS is used.)*

---

## Prototype Limitations & Safety
- Educational prototype; not a certified medical device; readings are estimates.
- Reactive navigation only; no SLAM or room mapping.
- False positives/missed falls possible; thresholds are prototype settings.
- Separate power rails with common ground; NOT galvanic isolation.
- Never test emergency calling with a real emergency number.

- Test log: [test-log.md](test-log.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)

---

## Documentation & Photos
- Full project photos, BOM PDF, wiring images and docs: [Google Drive Folder][https://drive.google.com/drive/folders/1_WCmZwC9mUFwkVfgCcn4PNdhdeFxf0JP]

---

## AI Usage Disclosure
AI tools were used for debugging assistance, documentation formatting, and code. All hardware design, wiring, assembly, testing, and final engineering decisions were performed by the me.
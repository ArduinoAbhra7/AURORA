# AURORA Test Log (Prototype)

## Verified
- I2C scan: MAX30100 0x57, MPU6050 0x68
- BioBand: live HR/SpO2 estimate shown in app; TTP223 hold 3s manual SOS
- ToF: <130 mm hard stop + physical left/right panning scan
- Side IR: wall proximity response
- Flame sensor: threshold alert input
- MQ-135: threshold reading via 1k/2k divider on GPIO 33
- Sentry: autonomous stop, link active, manual app drive
- Fall logic: staged free-fall <0.55g → impact >2.2g → stillness ~1g 2.5s → app fall screen + cancel timer
- ESP-NOW: direct band→rover with app-level ACK/retries

## NOT YET MEASURED
- End-to-end alert latency
- Wireless range
- Battery runtime (logic bank and motors)
- Fall detection confusion matrix / false-positive rate
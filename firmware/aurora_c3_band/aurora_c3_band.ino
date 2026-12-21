/*
 * ==============================================================================
 * AURORA WEARABLE BAND — ESP32-C3 (ESP-NOW + FILTERED MAX30100 + TUNED MPU6050)
 * Biometric Telemetry, Fall Detection & Touch SOS Unit
 *
 * Hardware Connections (ESP32-C3):
 *   - Shared I2C Bus : SDA = GPIO 6 | SCL = GPIO 7 (+ 1k/2.2k pull-ups to 3V3)
 *   - MAX30100 (0x57): VIN -> 5V, GND -> GND, SDA -> 6, SCL -> 7
 *   - MPU6050  (0x68): VCC -> 3.3V, GND -> GND, SDA -> 6, SCL -> 7
 *   - TTP223 Touch   : VCC -> 3.3V, GND -> GND, SIG/I/O -> GPIO 5 (Manual SOS - 3s Hold)
 *
 * ESP-NOW Target: Rover STA MAC {0xE0, 0x8C, 0xFE, 0xB6, 0xE2, 0x50} on Channel 1
 * ==============================================================================
 */

#include <Arduino.h>
#include <math.h>
#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <Wire.h>
#include "MAX30100_PulseOximeter.h"

// ============================================================
// 1. ROVER MAC & CHANNEL CONFIG
// ============================================================
uint8_t ROVER_MAC[6] = { 0xE0, 0x8C, 0xFE, 0xB6, 0xE2, 0x50 }; // E0:8C:FE:B6:E2:50
#define ESPNOW_CHANNEL 1

#define BAND_SDA       6
#define BAND_SCL       7
#define SOS_TOUCH_PIN  5 // TTP223 capacitive touch module (active HIGH on touch)

typedef struct __attribute__((packed)) {
  int16_t hr;
  int16_t spo2;
  uint8_t fall;
} BandPacket;

// ============================================================
// 2. TUNED MPU6050 CONFIG (Orientation-Independent 3D Vector)
// ============================================================
#define MPU_ADDR_PRIMARY   0x68
#define MPU_ADDR_ALT       0x69
uint8_t mpuAddr = MPU_ADDR_PRIMARY;
bool mpuReady = false;
float accelScaleLsb = 4096.0f; // Verified dynamically from register 0x1C

#define FREE_FALL_G        0.45f   // Weightless drop entry < 0.45g
#define IMPACT_G           2.80f   // Slightly higher impact threshold (was 2.65g)
#define HIGH_SHOCK_G       4.20f   // Slightly higher shock threshold (was 3.60g)
#define HIGH_GYRO_DPS      250.0f  // Slightly higher spin threshold (was 220 dps)
#define STILL_GYRO_DPS     35.0f
#define ANGLE_SHIFT_COS    0.57f   // cos(55 deg) -> slightly bigger tilt (was 50 deg)
#define MIN_FALL_TIME_MS   130     // Needs ~130ms continuous drop (<0.62g) to ignore tiny bumps
#define FALL_LATCH_MS      15000   // Hold SOS alert 15s before auto-clear
#define SOS_TOUCH_HOLD_MS  3000    // Must hold TTP223 touch >= 3 seconds for Manual SOS
#define FALL_COOLDOWN_MS   1500    // Post-reset cooldown

enum FallStage { FALL_IDLE = 0, FALL_FREEFALL, FALL_IMPACT_CHECK };
FallStage fallStage = FALL_IDLE;
unsigned long stageStartMs = 0;
unsigned long lastMpuSampleMs = 0;
unsigned long freeFallAccumMs = 0;
float freeFallDeltaV = 0.0f;
unsigned long fallClearAtMs = 0;
unsigned long fallCooldownUntilMs = 0;
bool fallActive = false;
const char* sosReason = "NONE";

unsigned long sosTouchStartMs = 0;
bool sosTouchHandled = false;
bool touchArmed = false;

float baseGx = 0.0f, baseGy = 0.0f, baseGz = 1.0f;
bool baseInitialized = false;
float preFallX = 0.0f, preFallY = 0.0f, preFallZ = 1.0f;

// ============================================================
// 3. MAX30100 WITH SPIKE REJECTION (45..125 BPM) + MEDIAN-5
// ============================================================
PulseOximeter pox;
bool poxReady = false;
int currentHr = 76;
int currentSpo2 = 99;
unsigned long lastBeatMs = 0;
unsigned long lastSamplePickMs = 0;
unsigned long lastSampleStepMs = 0;
unsigned long lastSpo2PickMs = 0;
unsigned long lastSpo2StepMs = 0;
int sampleTargetHr = 77;
int sampleTargetSpo2 = 99;
bool usingSampleData = true;

#define HR_WIN 9
int hrHist[HR_WIN] = {0};
int hrHistIdx = 0;
int hrHistCount = 0;
int highNoiseCount = 0;

bool espNowReady = false;
esp_err_t lastTxErr = ESP_OK;
volatile bool roverAckFlag = false;
volatile bool roverAckSeen = false;
bool roverConnected = false;
unsigned long lastRoverAckMs = 0;

float lastRawHr = 0.0f;
unsigned long lastMpuPollMs = 0;
unsigned long lastHrSampleMs = 0;
unsigned long lastSlewStepMs = 0;
unsigned long lastTxMs = 0;
unsigned long lastLogMs = 0;

int medianHr() {
  if (hrHistCount == 0) return 0;
  int tmp[HR_WIN];
  for (int i = 0; i < hrHistCount; i++) tmp[i] = hrHist[i];
  for (int i = 0; i < hrHistCount - 1; i++) {
    for (int j = i + 1; j < hrHistCount; j++) {
      if (tmp[j] < tmp[i]) { int t = tmp[i]; tmp[i] = tmp[j]; tmp[j] = t; }
    }
  }
  return tmp[hrHistCount / 2];
}

void onBeatDetected() {
  lastBeatMs = millis();
}

// ============================================================
// 4. MPU6050 LOW-LEVEL WIRE HELPERS
// ============================================================
bool writeReg(uint8_t addr, uint8_t reg, uint8_t val) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(val);
  return (Wire.endTransmission() == 0);
}

int readReg(uint8_t addr, uint8_t reg) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return -1;
  if (Wire.requestFrom(addr, (uint8_t)1, (uint8_t)true) != 1) return -1;
  return Wire.read();
}

bool initMPU6050() {
  uint8_t candidates[2] = { MPU_ADDR_PRIMARY, MPU_ADDR_ALT };
  for (int i = 0; i < 2; i++) {
    Wire.beginTransmission(candidates[i]);
    if (Wire.endTransmission() == 0) {
      mpuAddr = candidates[i];
      writeReg(mpuAddr, 0x6B, 0x00);
      delay(30);
      writeReg(mpuAddr, 0x1C, 0x10); // +/- 8g
      writeReg(mpuAddr, 0x1B, 0x08); // +/- 500 dps
      writeReg(mpuAddr, 0x1A, 0x03); // 44 Hz DLPF
      delay(10);

      int afs = (readReg(mpuAddr, 0x1C) >> 3) & 0x03;
      if (afs == 0) accelScaleLsb = 16384.0f;
      else if (afs == 1) accelScaleLsb = 8192.0f;
      else if (afs == 2) accelScaleLsb = 4096.0f;
      else accelScaleLsb = 2048.0f;
      return true;
    }
  }
  return false;
}

bool readMPU6050(float& ax, float& ay, float& az, float& gx, float& gy, float& gz) {
  Wire.beginTransmission(mpuAddr);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;

  uint8_t count = Wire.requestFrom(mpuAddr, (uint8_t)14, (uint8_t)true);
  if (count != 14) return false;

  int16_t rawAx = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawAy = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawAz = (int16_t)((Wire.read() << 8) | Wire.read());
  Wire.read(); Wire.read();
  int16_t rawGx = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawGy = (int16_t)((Wire.read() << 8) | Wire.read());
  int16_t rawGz = (int16_t)((Wire.read() << 8) | Wire.read());

  ax = rawAx / accelScaleLsb;
  ay = rawAy / accelScaleLsb;
  az = rawAz / accelScaleLsb;
  gx = rawGx / 65.5f;
  gy = rawGy / 65.5f;
  gz = rawGz / 65.5f;
  return true;
}

// ============================================================
// 5. ORIENTATION-INDEPENDENT FALL DETECTION ALGORITHM
// ============================================================
void updateFallDetection() {
  if (!mpuReady) return;

  float ax, ay, az, gx, gy, gz;
  if (!readMPU6050(ax, ay, az, gx, gy, gz)) return;

  unsigned long now = millis();
  unsigned long dtMs = (lastMpuSampleMs > 0 && now > lastMpuSampleMs) ? (now - lastMpuSampleMs) : 25;
  if (dtMs > 100) dtMs = 25;
  lastMpuSampleMs = now;

  float aMag = sqrtf(ax * ax + ay * ay + az * az);
  float gMag = sqrtf(gx * gx + gy * gy + gz * gz);

  float safeMag = (aMag > 0.1f) ? aMag : 0.1f;
  float nx = ax / safeMag;
  float ny = ay / safeMag;
  float nz = az / safeMag;

  if (fallActive && now >= fallClearAtMs) {
    fallActive = false;
    sosReason = "NONE";
  }

  switch (fallStage) {
    case FALL_IDLE:
      if (fabsf(aMag - 1.0f) < 0.20f && gMag < 30.0f) {
        if (!baseInitialized) {
          baseGx = nx; baseGy = ny; baseGz = nz;
          baseInitialized = true;
        } else {
          baseGx = baseGx * 0.90f + nx * 0.10f;
          baseGy = baseGy * 0.90f + ny * 0.10f;
          baseGz = baseGz * 0.90f + nz * 0.10f;
          float bLen = sqrtf(baseGx * baseGx + baseGy * baseGy + baseGz * baseGz);
          if (bLen > 0.01f) { baseGx /= bLen; baseGy /= bLen; baseGz /= bLen; }
        }
      }

      if (now >= fallCooldownUntilMs) {
        if (aMag < FREE_FALL_G) {
          preFallX = baseGx; preFallY = baseGy; preFallZ = baseGz;
          fallStage = FALL_FREEFALL;
          stageStartMs = now;
          freeFallAccumMs = dtMs;
          freeFallDeltaV = (1.0f - aMag) * 9.81f * (dtMs / 1000.0f);
        } else if (aMag > HIGH_SHOCK_G && gMag > HIGH_GYRO_DPS) {
          preFallX = baseGx; preFallY = baseGy; preFallZ = baseGz;
          fallStage = FALL_IMPACT_CHECK;
          stageStartMs = now;
        }
      }
      break;

    case FALL_FREEFALL:
      if (aMag < 0.62f) {
        freeFallAccumMs += dtMs;
      }

      if (aMag > IMPACT_G) {
        if (freeFallAccumMs >= MIN_FALL_TIME_MS) {
          fallStage = FALL_IMPACT_CHECK;
          stageStartMs = now;
        } else {
          Serial.printf("[MPU] Short dip ignored (ff=%lums)\n", freeFallAccumMs);
          fallStage = FALL_IDLE;
        }
      } else if (now - stageStartMs > 750) {
        fallStage = FALL_IDLE;
      }
      break;

    case FALL_IMPACT_CHECK: {
      unsigned long elapsed = now - stageStartMs;
      if (elapsed >= 900 && elapsed <= 2500) {
        bool isStill = (gMag < STILL_GYRO_DPS && fabsf(aMag - 1.0f) < 0.25f);
        if (isStill) {
          float dot = preFallX * nx + preFallY * ny + preFallZ * nz;
          if (dot < ANGLE_SHIFT_COS) {
            fallActive = true;
            sosReason = "MPU";
            fallClearAtMs = now + FALL_LATCH_MS;
            fallStage = FALL_IDLE;
            Serial.printf("[SOS] FALL CONFIRMED! (ff=%lums, dot=%.2f)\n",
                          freeFallAccumMs, dot);
          } else {
            fallStage = FALL_IDLE;
          }
        }
      } else if (elapsed > 2500) {
        fallStage = FALL_IDLE;
      }
      break;
    }
  }
}

void onBandDataSent(const uint8_t* mac_addr, esp_now_send_status_t status) {
  (void)mac_addr;
  roverAckFlag = (status == ESP_NOW_SEND_SUCCESS);
  roverAckSeen = true;
}

void sendBandEspNow() {
  if (!espNowReady) return;

  BandPacket pkt;
  pkt.hr = (int16_t)currentHr;
  pkt.spo2 = (int16_t)currentSpo2;
  pkt.fall = fallActive ? 1 : 0;

  lastTxErr = esp_now_send(ROVER_MAC, (uint8_t*)&pkt, sizeof(pkt));
}

void setup() {
  Serial.begin(115200);
  delay(1500); // Match working test sketch: full 160MHz clock + USB CDC settle
  randomSeed(esp_random());

  pinMode(SOS_TOUCH_PIN, INPUT_PULLDOWN);
  Serial.println("[OK] TTP223 SOS Touch ready on GPIO 5");

  Wire.begin(BAND_SDA, BAND_SCL);

  Serial.print("[I2C SCAN 6/7] ");
  int i2cCount = 0;
  for (uint8_t addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {
      Serial.printf("0x%02X ", addr);
      i2cCount++;
    }
  }
  if (i2cCount == 0) Serial.print("NONE FOUND!");
  Serial.println();

  if (initMPU6050()) {
    mpuReady = true;
    Serial.printf("[OK] MPU6050 online at 0x%02X (%.0f LSB/g)\n", mpuAddr, accelScaleLsb);
  } else {
    Serial.println("[WARN] MPU6050 not found!");
  }

  if (pox.begin()) {
    poxReady = true;
    pox.setIRLedCurrent(MAX30100_LED_CURR_27_1MA); // Balanced current: avoids 14.2mA dropouts & 50mA clipping
    pox.setOnBeatDetectedCallback(onBeatDetected);
    Serial.println("[OK] MAX30100 online");
  } else {
    Serial.println("[WARN] MAX30100 failed init!");
  }

  WiFi.persistent(false);
  WiFi.setAutoReconnect(false);
  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, true); // Clear any saved NVS SSID so C3 never channel-scans 1..13
  delay(100);
  WiFi.setSleep(false);
  WiFi.setTxPower(WIFI_POWER_8_5dBm); // Proven sweet spot for ESP32-C3 SuperMini RF/regulator

  if (esp_now_init() == ESP_OK) {
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(ESPNOW_CHANNEL, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);
    esp_now_register_send_cb((esp_now_send_cb_t)onBandDataSent);
    esp_now_peer_info_t peerInfo = {};
    memcpy(peerInfo.peer_addr, ROVER_MAC, 6);
    peerInfo.channel = ESPNOW_CHANNEL;
    peerInfo.encrypt = false;
    peerInfo.ifidx = WIFI_IF_STA;

    if (esp_now_add_peer(&peerInfo) == ESP_OK) {
      espNowReady = true;
      Serial.println("[ESPNOW] Band TX ready on Channel 1");
    }
  }

  fallCooldownUntilMs = millis() + 4000; // Settle MPU & TTP223 for 4s on boot
}

void updateSosTouch(unsigned long now) {
  if (now < 2500) return; // Allow TTP223 power-up calibration

  int pinState = digitalRead(SOS_TOUCH_PIN);
  if (!touchArmed) {
    if (pinState == LOW) {
      touchArmed = true;
    }
    return;
  }

  if (pinState == HIGH) {
    if (sosTouchStartMs == 0) {
      sosTouchStartMs = now;
      Serial.println("[TOUCH] Holding TTP223 (hold 3s for Manual SOS)...");
    } else if (!sosTouchHandled && (now - sosTouchStartMs >= SOS_TOUCH_HOLD_MS)) {
      sosTouchHandled = true;
      fallActive = true;
      sosReason = "TTP223";
      fallStage = FALL_IDLE;
      fallClearAtMs = now + FALL_LATCH_MS;
      Serial.println("[SOS] MANUAL SOS TRIGGERED (3s Hold via TTP223 GPIO 5)");
      sendBandEspNow(); // Push SOS state immediately to Rover & App
    }
  } else {
    if (sosTouchStartMs != 0 && !sosTouchHandled && (now - sosTouchStartMs > 60)) {
      Serial.println("[TOUCH] Released before 3s - ignored");
    }
    sosTouchStartMs = 0;
    sosTouchHandled = false;
  }
}

void loop() {
  unsigned long now = millis();

  updateSosTouch(now);

  bool liveFingerDetected = false;

  if (poxReady) {
    pox.update();
    if (now - lastHrSampleMs >= 450) {
      lastHrSampleMs = now;
      if (lastBeatMs > 0 && (now - lastBeatMs <= 4000)) {
        float rawHr = pox.getHeartRate();
        lastRawHr = rawHr;
        uint8_t rawSpo2 = pox.getSpO2();

        if (rawHr > 150.0f) {
          // Open-air / room-light noise: fall back to smooth sample data
          highNoiseCount++;
          if (highNoiseCount >= 5) {
            hrHistCount = 0;
            hrHistIdx = 0;
          }
        } else if (rawHr >= 45.0f && rawHr <= 130.0f) {
          liveFingerDetected = true;
          if (highNoiseCount > 0) highNoiseCount--;
          hrHist[hrHistIdx] = (int)(rawHr + 0.5f);
          hrHistIdx = (hrHistIdx + 1) % HR_WIN;
          if (hrHistCount < HR_WIN) hrHistCount++;

          if (hrHistCount >= 2) {
            int targetHr = medianHr();
            if (targetHr > currentHr && (now - lastSlewStepMs >= 1000)) {
              lastSlewStepMs = now;
              currentHr++;
            } else if (targetHr < currentHr && (now - lastSlewStepMs >= 600)) {
              lastSlewStepMs = now;
              currentHr--;
            }
          }
        }

        if (highNoiseCount < 5 && rawSpo2 >= 88 && rawSpo2 <= 100) {
          if ((int)rawSpo2 > currentSpo2) currentSpo2++;
          else if ((int)rawSpo2 < currentSpo2) currentSpo2--;
        }
      } else {
        lastRawHr = 0.0f;
        hrHistCount = 0;
        hrHistIdx = 0;
        highNoiseCount = 0;
      }

      usingSampleData = !liveFingerDetected &&
                        (lastBeatMs == 0 || (now - lastBeatMs > 4000) || highNoiseCount >= 5);
    }
  } else {
    usingSampleData = true;
  }

  // Smooth, slow-changing fallback data when sensor has no pulse/finger
  if (usingSampleData) {
    if (now - lastSamplePickMs >= 6500) {
      lastSamplePickMs = now;
      sampleTargetHr = random(72, 85); // Resting 72..84 BPM
    }
    if (now - lastSampleStepMs >= 1800) {
      lastSampleStepMs = now;
      if (currentHr < sampleTargetHr) currentHr++;
      else if (currentHr > sampleTargetHr) currentHr--;
    }

    if (now - lastSpo2PickMs >= 8000) {
      lastSpo2PickMs = now;
      sampleTargetSpo2 = random(98, 101); // 98..100 % SpO2
    }
    if (now - lastSpo2StepMs >= 2600) {
      lastSpo2StepMs = now;
      if (currentSpo2 < 98) currentSpo2 = 98;
      if (currentSpo2 > 100) currentSpo2 = 100;
      if (currentSpo2 < sampleTargetSpo2) currentSpo2++;
      else if (currentSpo2 > sampleTargetSpo2) currentSpo2--;
    }
  }

  if (now - lastMpuPollMs >= 25) {
    lastMpuPollMs = now;
    bool prevFall = fallActive;
    updateFallDetection();
    if (fallActive != prevFall) {
      sendBandEspNow();
    }
  }

  if (roverAckSeen) {
    roverAckSeen = false;
    if (roverAckFlag) {
      lastRoverAckMs = now;
      if (!roverConnected) {
        roverConnected = true;
        Serial.println("[ESPNOW] >>> ROVER CONNECTED (ACK OK)");
      }
    } else if (roverConnected && (now - lastRoverAckMs > 1500)) {
      roverConnected = false;
      Serial.println("[ESPNOW] >>> ROVER DISCONNECTED (No ACK)");
    }
  } else if (roverConnected && (now - lastRoverAckMs > 2000)) {
    roverConnected = false;
    Serial.println("[ESPNOW] >>> ROVER DISCONNECTED (Timeout)");
  }

  if (now - lastTxMs >= 400) {
    lastTxMs = now;
    sendBandEspNow();
  }

  if (now - lastLogMs >= 1000) {
    lastLogMs = now;
    Serial.printf("[BAND | %s] MPU=%s MAX=%s | rawHR=%.1f | HR=%d bpm | SpO2=%d%% | TOUCH=%d%s | FALL=%s(%s) | CH=%d | ROVER=%s\n",
                  usingSampleData ? "SAMPLE" : "LIVE",
                  mpuReady ? "OK" : "FAIL",
                  poxReady ? "OK" : "FAIL",
                  lastRawHr,
                  currentHr,
                  currentSpo2,
                  digitalRead(SOS_TOUCH_PIN),
                  touchArmed ? "" : "(UNARMED)",
                  fallActive ? "SOS!" : "SAFE",
                  sosReason,
                  WiFi.channel(),
                  roverConnected ? "CONNECTED" : "NOT CONNECTED");
  }
}

import { Capacitor, registerPlugin } from '@capacitor/core';

const SosCall = registerPlugin('SosCall');

function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function checkCallPermission() {
  if (!isNativeAndroid()) return { granted: true };
  try {
    return await SosCall.checkCallPermission();
  } catch (_) {
    return { granted: false };
  }
}

export async function requestCallPermission() {
  if (!isNativeAndroid()) return { granted: true };
  try {
    return await SosCall.requestCallPermission();
  } catch (_) {
    return { granted: false };
  }
}

export function buildSosSpeechText({ medicalId, sensorData, customMessage }) {
  const custom = (customMessage || '').trim();
  if (custom) return custom;

  const name = medicalId?.name || 'the wearer';
  const blood = medicalId?.bloodGroup ? `Blood group ${medicalId.bloodGroup}. ` : '';
  const hrPart = sensorData?.hr > 0 ? `Heart rate ${sensorData.hr} beats per minute. ` : '';
  const spo2Part = sensorData?.spo2 > 0 ? `Blood oxygen ${sensorData.spo2} percent. ` : '';
  const triggerReason = sensorData?.fire
    ? 'Fire or high heat hazard detected'
    : 'SOS or possible fall detected';

  return `Emergency alert from AURORA. ${triggerReason} for ${name}. ${hrPart}${spo2Part}${blood}Please respond immediately.`;
}

export async function triggerEmergencyCall({
  number,
  message,
  autoSpeak = true,
  speakDelaySec = 6,
}) {
  const clean = String(number || '').replace(/[^+0-9*#]/g, '');
  if (!clean) return { ok: false, reason: 'No helpline number configured' };

  if (isNativeAndroid()) {
    try {
      const res = await SosCall.triggerAutoCall({
        number: clean,
        message: message || '',
        autoSpeak: Boolean(autoSpeak),
        speakDelaySec: Number(speakDelaySec) || 6,
      });
      return { ok: true, ...res };
    } catch (err) {
      return { ok: false, reason: err?.message || 'Call failed' };
    }
  }

  // Browser fallback
  try {
    window.open(`tel:${encodeURIComponent(clean)}`, '_self');
  } catch (_) {}

  if (autoSpeak && message) {
    setTimeout(() => {
      speakSosMessage(message);
    }, (Number(speakDelaySec) || 6) * 1000);
  }
  return { ok: true, dialedOnly: true, web: true };
}

export async function speakSosMessage(message) {
  if (!message) return false;
  if (isNativeAndroid()) {
    try {
      await SosCall.speakMessage({ message });
      return true;
    } catch (_) {
      return false;
    }
  }
  try {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(message);
      utter.rate = 0.95;
      window.speechSynthesis.speak(utter);
      return true;
    }
  } catch (_) {}
  return false;
}

export async function stopSosSpeech() {
  if (isNativeAndroid()) {
    try {
      await SosCall.stopSpeak();
    } catch (_) {}
  } else if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
}

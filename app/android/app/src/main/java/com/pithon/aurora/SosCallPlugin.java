package com.pithon.aurora;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Locale;

@CapacitorPlugin(
    name = "SosCall",
    permissions = {
        @Permission(
            alias = "phone",
            strings = { Manifest.permission.CALL_PHONE }
        )
    }
)
public class SosCallPlugin extends Plugin {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private String pendingSpeech = null;
    private Runnable scheduledSpeakTask = null;

    @Override
    public void load() {
        super.load();
        initTts();
    }

    private void initTts() {
        if (tts != null) return;
        Context ctx = getContext();
        if (ctx == null) return;
        tts = new TextToSpeech(ctx.getApplicationContext(), status -> {
            if (status == TextToSpeech.SUCCESS) {
                int res = tts.setLanguage(Locale.US);
                ttsReady = (res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED);
                if (!ttsReady) {
                    tts.setLanguage(Locale.getDefault());
                    ttsReady = true;
                }
                tts.setSpeechRate(0.95f);
                if (pendingSpeech != null) {
                    String msg = pendingSpeech;
                    pendingSpeech = null;
                    speakInternal(msg, true);
                }
            }
        });
    }

    @PluginMethod
    public void checkCallPermission(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("phone") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestCallPermission(PluginCall call) {
        if (getPermissionState("phone") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("phone", call, "phonePermissionCallback");
    }

    @PermissionCallback
    private void phonePermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("phone") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void triggerAutoCall(PluginCall call) {
        String rawNumber = call.getString("number", "");
        String cleanNumber = rawNumber == null ? "" : rawNumber.replaceAll("[^+0-9*#]", "");
        if (cleanNumber.isEmpty()) {
            call.reject("Invalid helpline number");
            return;
        }

        String message = call.getString("message", "");
        boolean autoSpeak = call.getBoolean("autoSpeak", true);
        int speakDelaySec = call.getInt("speakDelaySec", 6);
        if (speakDelaySec < 2) speakDelaySec = 2;
        if (speakDelaySec > 20) speakDelaySec = 20;

        boolean hasPerm = getPermissionState("phone") == PermissionState.GRANTED;
        Intent callIntent = new Intent(hasPerm ? Intent.ACTION_CALL : Intent.ACTION_DIAL);
        callIntent.setData(Uri.parse("tel:" + Uri.encode(cleanNumber)));
        callIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);

        try {
            getContext().startActivity(callIntent);
        } catch (Exception e) {
            call.reject("Could not launch call: " + e.getMessage());
            return;
        }

        cancelScheduledSpeak();
        if (autoSpeak && message != null && !message.trim().isEmpty()) {
            final String msgToSpeak = message.trim();
            scheduledSpeakTask = () -> speakInternal(msgToSpeak, true);
            mainHandler.postDelayed(scheduledSpeakTask, speakDelaySec * 1000L);
        }

        JSObject ret = new JSObject();
        ret.put("calledDirect", hasPerm);
        ret.put("dialedOnly", !hasPerm);
        ret.put("number", cleanNumber);
        call.resolve(ret);
    }

    @PluginMethod
    public void speakMessage(PluginCall call) {
        String message = call.getString("message", "");
        if (message == null || message.trim().isEmpty()) {
            call.reject("Empty message");
            return;
        }
        speakInternal(message.trim(), false);
        JSObject ret = new JSObject();
        ret.put("speaking", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stopSpeak(PluginCall call) {
        cancelScheduledSpeak();
        if (tts != null) {
            try {
                tts.stop();
            } catch (Exception ignored) {
                /* noop */
            }
        }
        call.resolve();
    }

    private void cancelScheduledSpeak() {
        if (scheduledSpeakTask != null) {
            mainHandler.removeCallbacks(scheduledSpeakTask);
            scheduledSpeakTask = null;
        }
        pendingSpeech = null;
    }

    private void speakInternal(String message, boolean repeatTwice) {
        Context ctx = getContext();
        if (ctx != null) {
            try {
                AudioManager am = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
                if (am != null) {
                    am.setSpeakerphoneOn(true);
                    int maxVol = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                    int curVol = am.getStreamVolume(AudioManager.STREAM_MUSIC);
                    if (curVol < (int) (maxVol * 0.85f)) {
                        am.setStreamVolume(AudioManager.STREAM_MUSIC, (int) (maxVol * 0.9f), 0);
                    }
                }
            } catch (Exception ignored) {
                /* Best-effort speakerphone & volume boost */
            }
        }

        if (tts == null || !ttsReady) {
            pendingSpeech = message;
            initTts();
            return;
        }

        try {
            Bundle params = new Bundle();
            params.putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC);
            params.putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                tts.speak(message, TextToSpeech.QUEUE_FLUSH, params, "aurora_sos_1");
                if (repeatTwice) {
                    tts.playSilentUtterance(700, TextToSpeech.QUEUE_ADD, "aurora_pause");
                    tts.speak(message, TextToSpeech.QUEUE_ADD, params, "aurora_sos_2");
                }
            } else {
                tts.speak(message, TextToSpeech.QUEUE_FLUSH, null);
            }
        } catch (Exception ignored) {
            /* Best-effort TTS */
        }
    }

    @Override
    protected void handleOnDestroy() {
        cancelScheduledSpeak();
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {
                /* noop */
            }
            tts = null;
            ttsReady = false;
        }
        super.handleOnDestroy();
    }
}

package com.pithon.aurora;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.net.wifi.WifiNetworkSpecifier;
import android.os.Build;
import android.provider.Settings;
import androidx.annotation.NonNull;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(
    name = "RoverWifi",
    permissions = {
        @Permission(
            alias = "location",
            strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION
            }
        )
    }
)
public class RoverWifiPlugin extends Plugin {

    private ConnectivityManager.NetworkCallback specifierCallback;

    @PluginMethod
    public void requestLocationPermission(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("location", call, "locationPermissionCallback");
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("location") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    @PluginMethod
    public void getCurrentSsid(PluginCall call) {
        Context context = getContext();
        WifiManager wifiManager = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);

        boolean permGranted = getPermissionState("location") == PermissionState.GRANTED;
        boolean locationEnabled = lm != null && LocationManagerCompat.isLocationEnabled(lm);
        boolean wifiEnabled = wifiManager != null && wifiManager.isWifiEnabled();

        String ssid = resolveCurrentSsid(cm, wifiManager);

        JSObject ret = new JSObject();
        ret.put("ssid", ssid);
        ret.put("permissionGranted", permGranted);
        ret.put("locationEnabled", locationEnabled);
        ret.put("wifiEnabled", wifiEnabled);
        call.resolve(ret);
    }

    @PluginMethod
    public void connectToRover(PluginCall call) {
        String targetSsid = call.getString("ssid", "Aurora_AC621");
        String passphrase = call.getString("password", null);

        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) {
            call.reject("ConnectivityManager unavailable");
            return;
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            JSObject ret = new JSObject();
            ret.put("connected", false);
            ret.put("fallbackRequired", true);
            ret.put("reason", "Requires Android 10+ for WifiNetworkSpecifier");
            call.resolve(ret);
            return;
        }

        // Release any previous specifier callback cleanly before issuing a new request
        releaseSpecifierCallback(cm);

        WifiNetworkSpecifier.Builder specBuilder = new WifiNetworkSpecifier.Builder()
            .setSsid(targetSsid);
        if (passphrase != null && !passphrase.isEmpty()) {
            specBuilder.setWpa2Passphrase(passphrase);
        }

        NetworkRequest request = new NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .removeCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .setNetworkSpecifier(specBuilder.build())
            .build();

        final AtomicBoolean completed = new AtomicBoolean(false);

        specifierCallback = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(@NonNull Network network) {
                cm.bindProcessToNetwork(network);
                if (completed.compareAndSet(false, true)) {
                    JSObject ret = new JSObject();
                    ret.put("connected", true);
                    ret.put("ssid", targetSsid);
                    call.resolve(ret);
                }
            }

            @Override
            public void onUnavailable() {
                if (completed.compareAndSet(false, true)) {
                    call.reject("WifiNetworkSpecifier request unavailable or cancelled", "SPECIFIER_UNAVAILABLE");
                }
            }

            @Override
            public void onLost(@NonNull Network network) {
                cm.bindProcessToNetwork(null);
            }
        };

        try {
            cm.requestNetwork(request, specifierCallback, 25000);
        } catch (Exception ex) {
            if (completed.compareAndSet(false, true)) {
                call.reject("WifiNetworkSpecifier failed: " + ex.getMessage(), "SPECIFIER_ERROR", ex);
            }
        }
    }

    @PluginMethod
    public void bindToWifi(PluginCall call) {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        boolean bound = false;
        if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            for (Network net : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(net);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    bound = cm.bindProcessToNetwork(net);
                    if (bound) break;
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("bound", bound);
        call.resolve(ret);
    }

    @PluginMethod
    public void openWifiSettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_WIFI_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("Failed to open Wi-Fi Settings: " + ex.getMessage(), ex);
        }
    }

    @Override
    protected void handleOnDestroy() {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm != null) {
            releaseSpecifierCallback(cm);
        }
        super.handleOnDestroy();
    }

    private void releaseSpecifierCallback(ConnectivityManager cm) {
        if (specifierCallback != null) {
            try {
                cm.unregisterNetworkCallback(specifierCallback);
            } catch (Exception ignored) {
                // Ignore if already unregistered
            }
            specifierCallback = null;
        }
    }

    @SuppressWarnings("deprecation")
    private String resolveCurrentSsid(ConnectivityManager cm, WifiManager wifiManager) {
        // 1. Check NetworkCapabilities TransportInfo on Android 10+
        if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            for (Network network : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(network);
                if (caps != null && caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                    if (caps.getTransportInfo() instanceof WifiInfo) {
                        WifiInfo info = (WifiInfo) caps.getTransportInfo();
                        String cleaned = cleanSsid(info.getSSID());
                        if (cleaned != null) {
                            return cleaned;
                        }
                    }
                }
            }
        }

        // 2. Fallback to WifiManager.getConnectionInfo()
        if (wifiManager != null) {
            WifiInfo info = wifiManager.getConnectionInfo();
            if (info != null) {
                return cleanSsid(info.getSSID());
            }
        }

        return null;
    }

    private String cleanSsid(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.startsWith("\"") && trimmed.endsWith("\"") && trimmed.length() >= 2) {
            trimmed = trimmed.substring(1, trimmed.length() - 1);
        }
        if (trimmed.isEmpty() || "<unknown ssid>".equalsIgnoreCase(trimmed) || "0x".equalsIgnoreCase(trimmed)) {
            return null;
        }
        return trimmed;
    }
}

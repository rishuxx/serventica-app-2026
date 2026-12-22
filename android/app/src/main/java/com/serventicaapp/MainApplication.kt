package com.serventicaapp

import android.app.Application
import android.content.Context
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(ServenticaPackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // Emulator 10.0.2.2 NAT proxy can corrupt large chunked Metro bundles (OkHttp ProtocolException).
    // Default debug_http_host to localhost:8081 (via adb reverse) unless a custom LAN host is set.
    if (BuildConfig.DEBUG) {
      val prefs = getSharedPreferences("${packageName}_preferences", Context.MODE_PRIVATE)
      val currentHost = prefs.getString("debug_http_host", null)
      if (currentHost.isNullOrBlank() || currentHost.startsWith("10.0.2.2")) {
        prefs.edit().putString("debug_http_host", "localhost:8081").apply()
      }
    }
    loadReactNative(this)
  }
}

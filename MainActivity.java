package com.planetu.game;

import android.app.Activity;
import android.app.AlertDialog;
import android.os.Bundle;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;
import android.content.SharedPreferences;
import android.text.InputType;
import android.view.ViewGroup;
import android.view.WindowManager;

public class MainActivity extends Activity {
  private WebView web;
  private SharedPreferences prefs;
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    getWindow().setFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON, WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    prefs = getSharedPreferences("planet-u", MODE_PRIVATE);
    web = new WebView(this);
    web.setLayoutParams(new ViewGroup.LayoutParams(-1,-1));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setDatabaseEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false); s.setAllowFileAccess(true);
    web.setWebViewClient(new WebViewClient());
    web.setWebChromeClient(new WebChromeClient());
    setContentView(web);
    String url = prefs.getString("server_url", "");
    if (url.isEmpty()) askServer(); else openServer(url);
  }
  private void askServer() {
    EditText input = new EditText(this);
    input.setSingleLine(true); input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
    input.setHint("https://your-game-server.example");
    new AlertDialog.Builder(this).setTitle("اتصال Planet U")
      .setMessage("أدخل رابط HTTPS لموقع اللعبة المنشور:")
      .setView(input).setCancelable(false)
      .setPositiveButton("اتصال", (d,w) -> {
        String u=input.getText().toString().trim();
        if (!u.startsWith("https://")) { Toast.makeText(this,"يجب استخدام رابط HTTPS",Toast.LENGTH_LONG).show(); askServer(); return; }
        prefs.edit().putString("server_url",u).apply(); openServer(u);
      }).setNegativeButton("إغلاق", (d,w)->finish()).show();
  }
  private void openServer(String url) { web.loadUrl(url); }
  @Override public void onBackPressed() {
    if (web != null && web.canGoBack()) web.goBack(); else super.onBackPressed();
  }
}

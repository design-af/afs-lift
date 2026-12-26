package af.design.lift;

import android.os.Bundle;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    // Android's font size setting scales the app's text. Follow it, but only up to 115%, so the
    // one-screen pages (the new-day page, the set editor) keep fitting.
    private static final int MAX_TEXT_ZOOM = 115;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WorkoutHealthPlugin.class);
        registerPlugin(WorkoutTimersPlugin.class);
        registerPlugin(WidgetDataPlugin.class);
        registerPlugin(BarcodePlugin.class);
        super.onCreate(savedInstanceState);
        capTextZoom();
    }

    @Override
    public void onResume() {
        super.onResume();
        capTextZoom(); // the font size may have changed while the app was in the background
    }

    private void capTextZoom() {
        if (getBridge() == null) return;
        WebView wv = getBridge().getWebView();
        if (wv == null) return;
        float scale = getResources().getConfiguration().fontScale;
        wv.getSettings().setTextZoom(Math.min(Math.round(scale * 100), MAX_TEXT_ZOOM));
    }
}

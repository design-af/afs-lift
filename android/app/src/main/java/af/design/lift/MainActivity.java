package af.design.lift;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WorkoutHealthPlugin.class);
        super.onCreate(savedInstanceState);
    }
}

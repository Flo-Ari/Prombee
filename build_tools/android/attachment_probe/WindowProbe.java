package io.prombee.attachmentprobe;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.Arrays;
import java.util.List;

public class WindowProbe extends Instrumentation {
    private List<String> labels;

    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        labels = Arrays.asList(arguments.getString("labels", "").split("\\|"));
        start();
    }

    @Override public void onStart() {
        UiAutomation automation = getUiAutomation();
        AccessibilityServiceInfo info = automation.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS
                    | AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS;
        automation.setServiceInfo(info);

        // The native floating toolbar is a separate window. The active-window
        // dump used for WebView controls does not report its menu items.
        long deadline = SystemClock.uptimeMillis() + 5000;
        do {
            for (AccessibilityWindowInfo window : automation.getWindows()) {
                AccessibilityNodeInfo item = find(window.getRoot());
                if (item == null) continue;
                Rect bounds = new Rect();
                item.getBoundsInScreen(bounds);
                Bundle result = new Bundle();
                result.putString("match", label(item) + "\t" + bounds.centerX() + "\t" + bounds.centerY());
                finish(Activity.RESULT_OK, result);
                return;
            }
            SystemClock.sleep(200);
        } while (SystemClock.uptimeMillis() < deadline);
        finish(Activity.RESULT_CANCELED, new Bundle());
    }

    private String label(AccessibilityNodeInfo node) {
        String text = String.valueOf(node.getText());
        return labels.contains(text) ? text : String.valueOf(node.getContentDescription());
    }

    private AccessibilityNodeInfo find(AccessibilityNodeInfo node) {
        if (node == null) return null;
        // The editor tab and the Android selection menu both use “收藏”.
        if ("android.webkit.WebView".contentEquals(node.getClassName())) return null;
        if (node.isVisibleToUser() && labels.contains(label(node))) return node;
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo match = find(node.getChild(i));
            if (match != null) return match;
        }
        return null;
    }
}

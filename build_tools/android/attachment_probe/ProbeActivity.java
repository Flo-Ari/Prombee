package io.prombee.attachmentprobe;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Log;
import android.widget.TextView;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

public class ProbeActivity extends Activity {
    private static final String TAG = "PrombeeAttachmentProbe";
    private static final String PNG =
        "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGNQTH6NFTEMLQkAp1VbweV5gAEAAAAASUVORK5CYII=";
    private boolean clipboardChecked;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView status = new TextView(this);
        status.setText("Prombee Attachment Probe");
        setContentView(status);
        Intent intent = getIntent();

        try {
            if ("seed".equals(intent.getStringExtra("probe"))) {
                JSONObject expected = new JSONObject();
                seed(expected, "prombee-fixture.png", "image/png", Base64.decode(PNG, Base64.DEFAULT));
                seed(expected, "prombee-fixture.txt", "text/plain", "Attachment sharing test.\n".getBytes(StandardCharsets.UTF_8));
                Log.i(TAG, "seed " + expected);
            } else if (Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Uri> files = new ArrayList<>();
                if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                    ArrayList<Uri> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                    if (streams != null) files.addAll(streams);
                } else {
                    Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                    if (stream != null) files.add(stream);
                }
                JSONArray received = new JSONArray();
                for (Uri file : files) received.put(describe(file));
                Log.i(TAG, "share " + new JSONObject().put("action", intent.getAction()).put("files", received));
            }
        } catch (Exception error) {
            Log.e(TAG, "probe failed", error);
        }
    }

    @Override public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (!focused || clipboardChecked || !"clipboard".equals(getIntent().getStringExtra("probe"))) return;
        clipboardChecked = true;
        try {
            ClipboardManager clipboard = getSystemService(ClipboardManager.class);
            ClipData clip = clipboard.getPrimaryClip();
            if (clip == null) throw new IllegalStateException("clipboard is empty");
            JSONArray mimeTypes = new JSONArray();
            for (int i = 0; i < clip.getDescription().getMimeTypeCount(); i++)
                mimeTypes.put(clip.getDescription().getMimeType(i));
            JSONArray items = new JSONArray();
            for (int i = 0; i < clip.getItemCount(); i++) {
                ClipData.Item item = clip.getItemAt(i);
                items.put(item.getUri() == null
                    ? new JSONObject().put("text", item.getText())
                    : describe(item.getUri()));
            }
            Log.i(TAG, "clipboard " + new JSONObject().put("types", mimeTypes).put("items", items));
        } catch (Exception error) {
            Log.e(TAG, "probe failed", error);
        }
    }

    private void seed(JSONObject expected, String name, String type, byte[] bytes) throws Exception {
        ContentValues metadata = new ContentValues();
        metadata.put(MediaStore.Downloads.DISPLAY_NAME, name);
        metadata.put(MediaStore.Downloads.MIME_TYPE, type);
        metadata.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri destination = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, metadata);
        try (OutputStream output = getContentResolver().openOutputStream(destination)) {
            output.write(bytes);
        }
        expected.put(name, new JSONObject().put("type", type).put("sha256", hash(bytes)));
    }

    private JSONObject describe(Uri uri) throws Exception {
        try (InputStream input = getContentResolver().openInputStream(uri)) {
            if (input == null) throw new IllegalStateException("unable to open shared file");
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
            return new JSONObject()
                .put("name", uri.getLastPathSegment())
                .put("type", getContentResolver().getType(uri))
                .put("sha256", hash(bytes.toByteArray()));
        }
    }

    private static String hash(byte[] bytes) throws Exception {
        StringBuilder hex = new StringBuilder();
        for (byte value : MessageDigest.getInstance("SHA-256").digest(bytes)) {
            hex.append(String.format(Locale.ROOT, "%02x", value & 0xff));
        }
        return hex.toString();
    }
}

package io.prombee.android

import android.app.Activity
import android.Manifest
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.speech.RecognizerIntent
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.webkit.WebChromeClient
import android.webkit.ConsoleMessage
import android.webkit.PermissionRequest
import android.util.Log
import android.util.AtomicFile
import android.widget.TextView
import android.widget.FrameLayout
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.chaquo.python.Python
import com.chaquo.python.PyObject
import com.chaquo.python.android.AndroidPlatform
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class MainActivity : Activity() {
    private lateinit var view: WebView
    private var host: PyObject? = null
    private val worker = Executors.newCachedThreadPool()
    private val hooks = NativeHooks()
    @Volatile private var picker: PickRequest? = null
    private val exports = mutableMapOf<String, Uri>()
    private val draftFile by lazy { AtomicFile(File(filesDir, "editor-draft.json")) }
    private data class PickRequest(val kind: String, val initial: String, val latch: CountDownLatch = CountDownLatch(1), var path: String = "", var error: String? = null)
    private var origin = ""
    private var speechRequest: String? = null
    private var microphoneRequest: PermissionRequest? = null
    private data class EntryAction(val id: String, val label: String)
    @Volatile private var entryAction: EntryAction? = null

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        view = object : WebView(this) {
            override fun startActionMode(callback: ActionMode.Callback, type: Int): ActionMode? {
                val entry = entryAction
                if (entry == null || type != ActionMode.TYPE_FLOATING)
                    return super.startActionMode(callback, type)
                return super.startActionMode(entryMenu(callback, entry), type)
            }
        }
        view.settings.javaScriptEnabled = true
        view.settings.domStorageEnabled = true
        view.settings.allowFileAccess = false
        view.settings.allowContentAccess = false
        view.settings.setSupportZoom(false)
        view.addJavascriptInterface(Bridge(), "PrombeeAndroid")
        val debugging = applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE != 0
        view.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (!debugging) return super.onConsoleMessage(message)
                Log.i("PrombeeWeb", "${message.sourceId()}:${message.lineNumber()} ${message.message()}")
                return true
            }
            override fun onPermissionRequest(request: PermissionRequest) {
                if (request.origin.toString().trimEnd('/') != origin ||
                    !request.resources.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) ||
                    microphoneRequest != null) {
                    request.deny()
                } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(request.resources)
                } else {
                    microphoneRequest = request
                    requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 503)
                }
            }
            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (microphoneRequest === request) microphoneRequest = null
            }
        }
        view.webViewClient = object : WebViewClient() {
            override fun onPageFinished(v: WebView, url: String) {
                if (debugging) v.postDelayed({ v.evaluateJavascript("JSON.stringify({ready:!!window.prombeeReady,status:document.getElementById('status')?.textContent,body:document.body.innerText.slice(0,300),resources:performance.getEntriesByType('resource').map(r=>r.name)})") { Log.i("PrombeeWeb",it) } },5000)
            }
            override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if (url.toString().startsWith("$origin/") && url.path?.startsWith("/api/") != true) return false
                if (request.isForMainFrame && request.hasGesture() && url.scheme in listOf("https", "http")) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, url)) }
                }
                return true
            }
        }
        setContentView(TextView(this).apply { text = "Prombee…"; textSize = 22f; setPadding(32,64,32,32) })
        worker.execute {
            try {
                if (!Python.isStarted()) Python.start(AndroidPlatform(applicationContext))
                val root = File(filesDir, "runtime")
                copyAssets("frontend/dist", File(root, "frontend/dist"))
                copyAssets("backend/prombee/resources", File(root, "backend/prombee/resources"))
                host = Python.getInstance().getModule("prombee.adapters.android.host")
                    .callAttr("start", root.path, File(filesDir,"data").path, hooks)
                if (isFinishing || isDestroyed) { host?.callAttr("close"); return@execute }
                val url = host!!.callAttr("url").toString()
                origin = url.substringBefore("/?")
                runOnUiThread {
                    // WebView padding does not resize its HTML viewport. Inset a
                    // native parent so fixed headers/footers also remain visible.
                    WindowCompat.setDecorFitsSystemWindows(window, false)
                    val container = FrameLayout(this@MainActivity)
                    container.addView(view, FrameLayout.LayoutParams(-1, -1))
                    ViewCompat.setOnApplyWindowInsetsListener(container) { v, insets ->
                        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
                        v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                        insets
                    }
                    setContentView(container)
                    ViewCompat.requestApplyInsets(container)
                    view.loadUrl(url + "&lang=" + if (Locale.getDefault().language == "zh") "zh" else "en")
                }
            } catch (error: Exception) {
                runOnUiThread { AlertDialog.Builder(this).setTitle("Prombee").setMessage(error.message).setPositiveButton(android.R.string.ok,null).show() }
            }
        }
    }

    private fun entryMenu(callback: ActionMode.Callback, entry: EntryAction) =
        object : ActionMode.Callback2() {
            private val favoriteId = View.generateViewId()

            private fun addFavorite(menu: Menu): Boolean {
                if (menu.findItem(favoriteId) != null) return false
                menu.add(Menu.NONE, favoriteId, Menu.NONE, entry.label)
                    .setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
                return true
            }

            override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean {
                if (!callback.onCreateActionMode(mode, menu)) return false
                addFavorite(menu)
                return true
            }

            override fun onPrepareActionMode(mode: ActionMode, menu: Menu): Boolean {
                val prepared = callback.onPrepareActionMode(mode, menu)
                return addFavorite(menu) || prepared
            }

            override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
                if (item.itemId != favoriteId) return callback.onActionItemClicked(mode, item)
                val id = JSONObject.quote(entry.id)
                mode.finish()
                view.evaluateJavascript(
                    "document.dispatchEvent(new CustomEvent('prombee-android-favorite',{detail:$id}))",
                    null
                )
                return true
            }

            override fun onDestroyActionMode(mode: ActionMode) = callback.onDestroyActionMode(mode)

            override fun onGetContentRect(mode: ActionMode, view: View, outRect: Rect) {
                if (callback is ActionMode.Callback2) callback.onGetContentRect(mode, view, outRect)
                else super.onGetContentRect(mode, view, outRect)
            }
        }

    private fun copyAssets(source: String, target: File) {
        val children = assets.list(source) ?: emptyArray()
        if (children.isEmpty()) {
            target.parentFile?.mkdirs()
            assets.open(source).use { input -> target.outputStream().use { input.copyTo(it) } }
        } else {
            target.mkdirs()
            for (name in children) copyAssets("$source/$name", File(target,name))
        }
    }

    inner class Bridge {
        @JavascriptInterface fun entryMenuTarget(id: String, label: String) {
            entryAction = if (id.isBlank()) null else EntryAction(id, label)
        }

        @JavascriptInterface
        fun readDraft(): String = runCatching { draftFile.readFully().toString(Charsets.UTF_8) }.getOrDefault("")

        @JavascriptInterface
        fun writeDraft(draft: String) {
            if (draft.isEmpty()) {
                draftFile.delete()
                return
            }
            runCatching {
                val stream = draftFile.startWrite()
                try {
                    stream.write(draft.toByteArray(Charsets.UTF_8))
                    draftFile.finishWrite(stream)
                } catch (error: Exception) {
                    draftFile.failWrite(stream)
                    throw error
                }
            }.onFailure { Log.w("Prombee", "Could not preserve the editor draft", it) }
        }
        @JavascriptInterface fun copy(text: String, ids: String, requestId: String) {
            worker.execute {
                val error = runCatching { host!!.callAttr("copy",text,ids) }.exceptionOrNull()?.message
                val detail = JSONObject().put("id",requestId).put("ok",error == null).put("error",error ?: "")
                runOnUiThread { view.evaluateJavascript("window.dispatchEvent(new CustomEvent('prombee-android-copy',{detail:$detail}))",null) }
            }
        }
        @JavascriptInterface fun speech(requestId: String, language: String) { runOnUiThread {
            if (speechRequest != null) { speechResult(requestId,"","service-not-allowed"); return@runOnUiThread }
            speechRequest = requestId
            try {
                startActivityForResult(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, language.ifBlank { Locale.getDefault().toLanguageTag() }), 502)
            } catch (_: Exception) { speechRequest = null; speechResult(requestId,"","service-not-allowed") }
        } }
        @JavascriptInterface fun stopSpeech() { runOnUiThread {
            val id=speechRequest ?: return@runOnUiThread
            speechRequest=null
            runCatching { finishActivity(502) }
            speechResult(id,"","aborted")
        } }
        @JavascriptInterface fun closeFinished() { runOnUiThread { finish() } }
    }

    // Called only by the embedded, authenticated Python API, never by arbitrary JS.
    inner class NativeHooks {
        private val feedbackSessions by lazy { FeedbackSessionStore(applicationContext) }

        fun readFeedbackSession(origin: String) = feedbackSessions.load(origin)
        fun saveFeedbackSession(origin: String, secret: String) = feedbackSessions.save(origin, secret)
        fun clearFeedbackSession(origin: String) = feedbackSessions.clear(origin)
        @Suppress("DEPRECATION")
        fun applications(): String {
            val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val entries = packageManager.queryIntentActivities(intent, 0)
                .filter { it.activityInfo.exported && it.activityInfo.enabled && it.activityInfo.applicationInfo.enabled && it.activityInfo.packageName != packageName }
                .distinctBy { it.activityInfo.packageName }
                .sortedBy { it.loadLabel(packageManager).toString().lowercase(Locale.getDefault()) }
            return JSONArray().apply {
                entries.forEach { app ->
                    val id = app.activityInfo.packageName
                    put(JSONObject().put("kind", "application").put("id", "android:$id")
                        .put("identity", id).put("name", app.loadLabel(packageManager).toString()))
                }
            }.toString()
        }
        private fun launch(intent: Intent): String {
            val latch = CountDownLatch(1)
            var failure = ""
            runOnUiThread {
                try { startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                catch (_: android.content.ActivityNotFoundException) { failure = "目标应用不可用，请刷新后重新选择" }
                catch (_: SecurityException) { failure = "系统不允许打开目标应用" }
                finally { latch.countDown() }
            }
            return if (latch.await(5, TimeUnit.SECONDS)) failure else "应用启动超时"
        }
        fun launchPackage(id: String): String {
            if (id == packageName) return "不能跳转到提示蜂自身"
            val intent = packageManager.getLaunchIntentForPackage(id)
                ?: return "目标应用已移除或停用，请刷新后重新选择"
            return launch(intent)
        }
        fun openUrl(url: String): String {
            val uri = Uri.parse(url)
            if (uri.scheme !in listOf("https", "http") || uri.host.isNullOrBlank()) return "网页地址无效"
            return launch(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE))
        }

        fun installUpdate(path: String): String {
            val file = File(path).canonicalFile
            val directory = File(filesDir, "data/updates").canonicalFile
            if (file.parentFile != directory || !file.isFile || file.extension != "apk") return "更新文件无效"
            if (!packageManager.canRequestPackageInstalls()) {
                val error = launch(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
                return error.ifBlank { "permission-required" }
            }
            @Suppress("DEPRECATION")
            val flags = android.content.pm.PackageManager.GET_SIGNATURES
            @Suppress("DEPRECATION")
            val archive = packageManager.getPackageArchiveInfo(file.path, flags) ?: return "无法读取更新包"
            @Suppress("DEPRECATION")
            val installed = packageManager.getPackageInfo(packageName, flags)
            @Suppress("DEPRECATION")
            if (archive.packageName != packageName || archive.versionCode <= installed.versionCode ||
                archive.signatures?.map { it.toCharsString() }?.toSet() != installed.signatures?.map { it.toCharsString() }?.toSet()) return "更新包签名、版本或应用标识不匹配"
            val shared = File(cacheDir,"share/updates").apply { mkdirs() }
            val target = File(shared,"Prombee-update.apk")
            file.copyTo(target, overwrite=true)
            val uri = FileProvider.getUriForFile(this@MainActivity,"$packageName.files",target)
            return launch(Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        }

        fun pick(kind: String, initial: String): String {
            synchronized(this) {
                if (picker != null) throw IllegalStateException("文件选择器已打开")
                val pending = PickRequest(kind, initial)
                picker = pending
                runOnUiThread {
                    val saving = kind == "save" || kind == "saveAttachment"
                    val intent = Intent(if (saving) Intent.ACTION_CREATE_DOCUMENT else Intent.ACTION_OPEN_DOCUMENT)
                        .addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(if (kind == "attachment" || kind == "saveAttachment") "*/*" else "text/plain")
                    if (saving) intent.putExtra(Intent.EXTRA_TITLE, File(initial).name.ifBlank { "提示词.txt" })
                    try { startActivityForResult(intent, 501) }
                    catch (error: Exception) {
                        pending.error = error.message ?: "无法打开文件选择器"
                        picker = null
                        pending.latch.countDown()
                    }
                }
                if (!pending.latch.await(5,TimeUnit.MINUTES)) { picker = null; return "" }
                pending.error?.let { throw IllegalStateException(it) }
                return pending.path
            }
        }
        fun publishExport(path: String) {
            val file = File(path).canonicalFile
            val uri = synchronized(exports) { exports.remove(file.path) }
                ?: throw IllegalStateException("保存位置已失效，请重新选择")
            val selected = requireNotNull(contentResolver.openInputStream(uri)) { "无法读取所选文件" }
            selected.use { require(it.read() == -1) { "所选文件已有内容，请使用新文件名" } }
            contentResolver.openOutputStream(uri,"wt").use { output ->
                requireNotNull(output) { "无法写入所选文件" }
                file.inputStream().use { it.copyTo(output) }
            }
        }
        private fun stageAttachments(paths: String): List<Uri> {
            val list = JSONArray(paths)
            if (list.length() == 0) return emptyList()
            val cache = File(cacheDir, "share/attachments").apply { mkdirs() }
            val expired = System.currentTimeMillis() - TimeUnit.DAYS.toMillis(1)
            cache.listFiles()?.forEach { if (it.lastModified() < expired) it.deleteRecursively() }
            val folder = File(cache, UUID.randomUUID().toString())
            return runCatching {
                (0 until list.length()).map { index ->
                    val source = File(list.getString(index))
                    val target = File(File(folder, index.toString()), source.name)
                    source.copyTo(target)
                    FileProvider.getUriForFile(this@MainActivity, "$packageName.files", target)
                }
            }.onFailure { folder.deleteRecursively() }.getOrThrow()
        }

        private fun attachmentTypes(uris: List<Uri>) =
            uris.map { contentResolver.getType(it) ?: "application/octet-stream" }.distinct()

        private fun clipboardData(text: String, uris: List<Uri>, types: List<String>): ClipData {
            if (uris.isEmpty()) return ClipData.newPlainText("Prombee", text)
            val hasText = text.isNotEmpty()
            val mimeTypes = if (hasText) (listOf("text/plain") + types).distinct() else types
            val first = if (hasText) ClipData.Item(text) else ClipData.Item(uris.first())
            return ClipData("Prombee", mimeTypes.toTypedArray(), first).apply {
                (if (hasText) uris else uris.drop(1)).forEach { addItem(ClipData.Item(it)) }
            }
        }

        fun shareAttachments(paths: String): String {
            return runCatching {
                val uris = stageAttachments(paths)
                require(uris.isNotEmpty()) { "请选择要分享的附件" }
                val types = attachmentTypes(uris)
                val family = types.map { it.substringBefore('/') }.distinct().singleOrNull()
                val single = uris.size == 1
                val send = Intent(if (single) Intent.ACTION_SEND else Intent.ACTION_SEND_MULTIPLE).apply {
                    type = types.singleOrNull() ?: family?.let { "$it/*" } ?: "*/*"
                    if (single) putExtra(Intent.EXTRA_STREAM, uris.first())
                    else putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(uris))
                    clipData = clipboardData("", uris, types)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                launch(Intent.createChooser(send, null))
            }.getOrElse { it.message ?: "无法分享附件" }
        }

        fun copy(text: String, paths: String) {
            val uris = stageAttachments(paths)
            val clip = clipboardData(text, uris, attachmentTypes(uris))
            val latch = CountDownLatch(1)
            var failure: Exception? = null
            runOnUiThread {
                try {
                    (getSystemService(CLIPBOARD_SERVICE) as ClipboardManager).setPrimaryClip(clip)
                } catch (error: Exception) {
                    failure = error
                } finally {
                    latch.countDown()
                }
            }
            check(latch.await(5,TimeUnit.SECONDS)) { "剪贴板写入超时" }
            failure?.let { throw it }
        }
    }

    private fun speechResult(id: String, text: String, error: String) {
        val detail=JSONObject().put("id",id).put("text",text).put("error",error)
        view.evaluateJavascript("window.dispatchEvent(new CustomEvent('prombee-android-speech',{detail:$detail}))",null)
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code != 503) return
        val request = microphoneRequest ?: return
        microphoneRequest = null
        if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED) request.grant(request.resources)
        else request.deny()
    }

    @Deprecated("Android activity result compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode,resultCode,data)
        if (requestCode == 502) {
            val id=speechRequest ?: return
            speechRequest=null
            val text=data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull() ?: ""
            val error = when {
                resultCode == RESULT_OK && text.isNotEmpty() -> ""
                resultCode == RESULT_OK || resultCode == RecognizerIntent.RESULT_NO_MATCH -> "no-speech"
                resultCode == RecognizerIntent.RESULT_NETWORK_ERROR -> "network"
                resultCode == Activity.RESULT_CANCELED -> "aborted"
                else -> "service-not-allowed"
            }
            speechResult(id, text, error)
            return
        }
        if (requestCode != 501) return
        val pending=picker ?: return
        worker.execute {
            try {
                val uri = data?.data
                if (resultCode == RESULT_OK && uri != null) {
                    var name = "附件"
                    contentResolver.query(uri,arrayOf(OpenableColumns.DISPLAY_NAME),null,null,null)?.use { if(it.moveToFirst()) name=it.getString(0) }
                    val folder=File(filesDir,"data/imports/${UUID.randomUUID()}").apply { mkdirs() }
                    if (pending.kind == "save" || pending.kind == "saveAttachment") {
                        val filename = File(name).name
                        val target = File(folder, if (pending.kind == "save" && !filename.endsWith(".txt", true)) "$filename.txt" else filename)
                        synchronized(exports) { exports[target.canonicalPath]=uri }
                        pending.path = target.path
                    } else contentResolver.openInputStream(uri).use { input ->
                        val target = File(folder, File(name).name)
                        requireNotNull(input)
                        target.outputStream().use { output ->
                            val buffer=ByteArray(65536);var total=0L
                            while(true) { val n=input.read(buffer);if(n<0)break;total+=n;require(total<=64L*1024*1024){"附件不可超过 64 MB"};output.write(buffer,0,n) }
                        }
                        pending.path = target.path
                    }
                }
            } catch (error: Exception) {
                pending.error = error.message ?: "无法访问所选文件"
            } finally { picker=null;pending.latch.countDown() }
        }
    }

    override fun onPause() {
        if (::view.isInitialized) view.evaluateJavascript("window.dispatchEvent(new Event('prombee-background'))",null)
        super.onPause()
    }
    @Deprecated("Back compatibility")
    override fun onBackPressed() {
        if (host == null) { finish(); return }
        view.evaluateJavascript("window.dispatchEvent(new Event('prombee-close'))",null)
        view.postDelayed({ if (!isFinishing) finish() }, 6000)
    }
    override fun onDestroy() {
        picker?.latch?.countDown()
        view.removeJavascriptInterface("PrombeeAndroid");view.destroy()
        worker.execute { host?.callAttr("close");worker.shutdown() }
        super.onDestroy()
    }
}

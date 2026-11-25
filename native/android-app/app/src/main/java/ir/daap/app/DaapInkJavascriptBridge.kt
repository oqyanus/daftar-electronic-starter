package ir.daap.app

import android.app.Activity
import android.net.Uri
import android.webkit.WebView
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognition
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModel
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognitionModelIdentifier
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizer
import com.google.mlkit.vision.digitalink.recognition.DigitalInkRecognizerOptions
import com.google.mlkit.vision.digitalink.recognition.Ink
import com.google.mlkit.vision.digitalink.recognition.RecognitionContext
import com.google.mlkit.vision.digitalink.recognition.WritingArea
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Reference bridge for a trusted Android WebView containing the bundled DAAP app.
 * Register only after loading the app's trusted local origin/assets.
 */
class DaapInkJavascriptBridge(
    private val activity: Activity,
    private val webView: WebView,
    private val trustedOrigin: Uri
) {
    @Volatile private var closed = false
    private val modelManager = RemoteModelManager.getInstance()
    private val downloadsInFlight = ConcurrentHashMap.newKeySet<String>()

    fun postMessage(rawMessage: String, sourceOrigin: Uri, isMainFrame: Boolean) {
        if (closed || !isMainFrame || !isSameOrigin(sourceOrigin, trustedOrigin)) return
        var requestId = ""
        var pageId = ""
        var language = "fa"
        try {
            require(rawMessage.length <= MAX_MESSAGE_CHARS) { "درخواست تشخیص بیش از حد بزرگ است." }
            val request = JSONObject(rawMessage)
            val messageType = request.optString("type")
            requestId = request.optString("requestId")
            language = request.optString("language", "fa")
            require(language == "fa" || language == "en-US") { "زبان تشخیص پشتیبانی نمی‌شود." }

            when (messageType) {
                "ink-model-status" -> {
                    require(requestId.isNotBlank()) { "شناسه درخواست معتبر نیست." }
                    checkModelStatus(language, requestId)
                    return
                }
                "download-ink-model" -> {
                    require(requestId.isNotBlank()) { "شناسه درخواست معتبر نیست." }
                    requestModelDownload(language, requestId)
                    return
                }
                "recognize-ink" -> Unit
                else -> return
            }

            require(requestId.isNotBlank()) { "شناسه درخواست معتبر نیست." }
            pageId = request.getString("pageId")
            val lines = request.optJSONArray("lines") ?: JSONArray()
            require(lines.length() in 1..MAX_LINES) { "تعداد خط‌های دست‌نویس خارج از محدوده مجاز است." }
            var totalStrokes = 0
            var totalPoints = 0
            for (lineIndex in 0 until lines.length()) {
                val line = lines.getJSONObject(lineIndex)
                val area = line.optJSONObject("writingArea") ?: JSONObject()
                val areaWidth = area.optDouble("width", Double.NaN)
                val areaHeight = area.optDouble("height", Double.NaN)
                require(
                    areaWidth.isFinite() && areaHeight.isFinite()
                        && areaWidth in 1.0..1000.0 && areaHeight in 1.0..1414.0
                ) {
                    "ابعاد ناحیه نوشتن معتبر نیست."
                }
                val strokes = line.optJSONArray("strokes") ?: JSONArray()
                totalStrokes += strokes.length()
                for (strokeIndex in 0 until strokes.length()) {
                    val points = strokes.getJSONObject(strokeIndex).optJSONArray("points") ?: JSONArray()
                    require(points.length() >= 1) { "یکی از مسیرهای دست‌نویسی نقطه ندارد." }
                    totalPoints += points.length()
                    for (pointIndex in 0 until points.length()) {
                        val point = points.getJSONObject(pointIndex)
                        val x = point.optDouble("x", Double.NaN)
                        val y = point.optDouble("y", Double.NaN)
                        val t = point.optLong("t", -1L)
                        require(
                            x.isFinite() && y.isFinite() && x in 0.0..1000.0
                                && y in 0.0..1414.0 && t in 0L..MAX_POINT_TIME_MS
                        ) { "مختصات یا زمان یکی از نقاط دست‌نویسی نامعتبر است." }
                    }
                }
            }
            require(totalStrokes in 1..MAX_STROKES && totalPoints in 2..MAX_POINTS) {
                "حجم دست‌نوشته از محدوده مجاز بیشتر است؛ آن را در چند بخش تشخیص دهید."
            }
            val model = createModel(language)
            ensureModelAndRecognize(request, model, requestId, pageId, language)
        } catch (error: Exception) {
            sendResult(requestId, pageId, language, error = error.localizedMessage ?: "درخواست تشخیص نامعتبر است.")
        }
    }

    private fun createModel(language: String): DigitalInkRecognitionModel {
        val identifier = DigitalInkRecognitionModelIdentifier.fromLanguageTag(language)
            ?: throw IllegalArgumentException("مدل زبان انتخاب‌شده پیدا نشد.")
        return DigitalInkRecognitionModel.builder(identifier).build()
    }

    private fun checkModelStatus(language: String, requestId: String) {
        if (downloadsInFlight.contains(language)) {
            sendModelStatus(requestId, language, "downloading")
            return
        }
        val model = try {
            createModel(language)
        } catch (error: Exception) {
            sendModelStatus(requestId, language, "error", error.localizedMessage ?: "مدل این زبان در دسترس نیست.")
            return
        }
        modelManager.isModelDownloaded(model)
            .addOnSuccessListener { downloaded ->
                sendModelStatus(requestId, language, if (downloaded) "ready" else "not-downloaded")
            }
            .addOnFailureListener { error ->
                sendModelStatus(
                    requestId,
                    language,
                    "error",
                    error.localizedMessage ?: "بررسی وضعیت مدل ناموفق بود."
                )
            }
    }

    private fun requestModelDownload(language: String, requestId: String) {
        val model = try {
            createModel(language)
        } catch (error: Exception) {
            sendModelStatus(requestId, language, "error", error.localizedMessage ?: "مدل این زبان در دسترس نیست.")
            return
        }
        modelManager.isModelDownloaded(model)
            .addOnSuccessListener { downloaded ->
                if (downloaded) {
                    sendModelStatus(requestId, language, "ready")
                } else {
                    downloadModel(language, requestId)
                }
            }
            .addOnFailureListener { error ->
                sendModelStatus(
                    requestId,
                    language,
                    "error",
                    error.localizedMessage ?: "بررسی مدل پیش از دریافت ناموفق بود."
                )
            }
    }

    private fun ensureModelAndRecognize(
        request: JSONObject,
        model: DigitalInkRecognitionModel,
        requestId: String,
        pageId: String,
        language: String
    ) {
        modelManager.isModelDownloaded(model)
            .addOnSuccessListener { downloaded ->
                if (downloaded) {
                    sendModelStatus(requestId, language, "ready")
                    recognize(request, model, requestId, pageId, language)
                } else {
                    downloadModel(
                        language,
                        requestId,
                        onReady = { recognize(request, model, requestId, pageId, language) },
                        onFailure = { message ->
                            sendResult(requestId, pageId, language, error = "دریافت مدل زبان انجام نشد: " + message)
                        }
                    )
                }
            }
            .addOnFailureListener { error ->
                val message = error.localizedMessage ?: "بررسی مدل زبان ناموفق بود."
                sendModelStatus(requestId, language, "error", message)
                sendResult(requestId, pageId, language, error = message)
            }
    }

    private fun downloadModel(
        language: String,
        requestId: String,
        onReady: (() -> Unit)? = null,
        onFailure: ((String) -> Unit)? = null
    ) {
        val model = try {
            createModel(language)
        } catch (error: Exception) {
            val message = error.localizedMessage ?: "مدل این زبان در دسترس نیست."
            sendModelStatus(requestId, language, "error", message)
            onFailure?.invoke(message)
            return
        }
        downloadsInFlight.add(language)
        sendModelStatus(requestId, language, "downloading")
        modelManager.download(model, DownloadConditions.Builder().build())
            .addOnSuccessListener {
                downloadsInFlight.remove(language)
                sendModelStatus(requestId, language, "ready")
                onReady?.invoke()
            }
            .addOnFailureListener { error ->
                downloadsInFlight.remove(language)
                val message = error.localizedMessage ?: "دریافت مدل زبان ناموفق بود."
                sendModelStatus(requestId, language, "error", message)
                onFailure?.invoke(message)
            }
    }

    private fun recognize(request: JSONObject, model: DigitalInkRecognitionModel, requestId: String, pageId: String, language: String) {
        try {
            val lines = request.optJSONArray("lines") ?: JSONArray()
            if (lines.length() == 0) {
                sendResult(requestId, pageId, language, error = "خطی برای تشخیص پیدا نشد.")
                return
            }
            val recognizer: DigitalInkRecognizer = DigitalInkRecognition.getClient(
                DigitalInkRecognizerOptions.builder(model).build()
            )
            val recognizedLines = mutableListOf<String>()
            val candidateLines = mutableListOf<List<String>>()
            val initialContext = request.optString("preContext", "").takeLast(20)

            fun recognizeLine(index: Int) {
                if (index >= lines.length()) {
                    recognizer.close()
                    var combined = listOf("")
                    candidateLines.forEach { options ->
                        val choices = options.ifEmpty { listOf("") }
                        combined = combined.flatMap { prefix -> choices.map { choice ->
                            if (prefix.isEmpty()) choice else if (choice.isEmpty()) prefix else "$prefix\n$choice"
                        } }.take(5)
                    }
                    val best = recognizedLines.filter { it.isNotBlank() }.joinToString("\n")
                    val candidates = JSONArray()
                    combined.filter { it.isNotBlank() }.forEach { candidates.put(it) }
                    sendResult(requestId, pageId, language, text = best, candidates = candidates, engine = "Google ML Kit Digital Ink")
                    return
                }

                val line = lines.getJSONObject(index)
                val pointsForLine = line.getJSONArray("strokes")
                val inkBuilder = Ink.builder()
                for (strokeIndex in 0 until pointsForLine.length()) {
                    val points = pointsForLine.getJSONObject(strokeIndex).getJSONArray("points")
                    if (points.length() == 0) continue
                    val strokeBuilder = Ink.Stroke.builder()
                    for (pointIndex in 0 until points.length()) {
                        val point = points.getJSONObject(pointIndex)
                        strokeBuilder.addPoint(Ink.Point.create(
                            point.getDouble("x").toFloat(),
                            point.getDouble("y").toFloat(),
                            point.optLong("t", pointIndex * 16L)
                        ))
                    }
                    inkBuilder.addStroke(strokeBuilder.build())
                }
                val area = line.optJSONObject("writingArea") ?: JSONObject()
                val contextBuilder = RecognitionContext.builder()
                    .setWritingArea(WritingArea(area.optDouble("width", 1000.0).toFloat(), area.optDouble("height", 80.0).toFloat()))
                val contextText = if (index == 0) initialContext else recognizedLines.lastOrNull().orEmpty().takeLast(20)
                if (contextText.isNotBlank()) contextBuilder.setPreContext(contextText)

                recognizer.recognize(inkBuilder.build(), contextBuilder.build())
                    .addOnSuccessListener { result ->
                        val choices = result.candidates.map { it.text }.filter { it.isNotBlank() }.take(5)
                        candidateLines.add(choices)
                        recognizedLines.add(choices.firstOrNull().orEmpty())
                        recognizeLine(index + 1)
                    }
                    .addOnFailureListener { error ->
                        recognizer.close()
                        sendResult(requestId, pageId, language, error = error.localizedMessage ?: "تشخیص یکی از خط‌ها ناموفق بود.")
                    }
            }
            recognizeLine(0)
        } catch (error: Exception) {
            sendResult(requestId, pageId, language, error = error.localizedMessage ?: "ساختار دست‌نوشته قابل تشخیص نیست.")
        }
    }

    fun close() {
        closed = true
    }

    private fun isSameOrigin(first: Uri, second: Uri): Boolean {
        fun normalizedPort(uri: Uri): Int = when {
            uri.port != -1 -> uri.port
            uri.scheme.equals("https", ignoreCase = true) -> 443
            uri.scheme.equals("http", ignoreCase = true) -> 80
            else -> -1
        }
        return first.scheme.equals(second.scheme, ignoreCase = true)
            && first.host.equals(second.host, ignoreCase = true)
            && normalizedPort(first) == normalizedPort(second)
    }

    private fun sendModelStatus(
        requestId: String,
        language: String,
        state: String,
        error: String? = null
    ) {
        if (closed) return
        val response = JSONObject()
            .put("type", "daap:ink-model-status")
            .put("requestId", requestId)
            .put("language", if (language == "en-US") "en-US" else "fa")
            .put("state", state)
        if (error != null) response.put("error", error)
        val encoded = JSONObject.quote(response.toString())
        activity.runOnUiThread {
            if (!closed && !webView.isAttachedToWindow) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('daap:ink-model-status',{detail:JSON.parse($encoded)}));",
                null
            )
        }
    }

    private fun sendResult(
        requestId: String,
        pageId: String,
        language: String,
        text: String? = null,
        candidates: JSONArray? = null,
        error: String? = null,
        engine: String? = null
    ) {
        if (closed) return
        val response = JSONObject()
            .put("type", "daap:ink-recognition-result")
            .put("requestId", requestId)
            .put("pageId", pageId)
            .put("language", if (language == "en-US") "en-US" else "fa")
        if (text != null) response.put("text", text)
        if (candidates != null) response.put("candidates", candidates)
        if (error != null) response.put("error", error)
        if (engine != null) response.put("engine", engine)
        val encoded = JSONObject.quote(response.toString())
        activity.runOnUiThread {
            if (!closed && !webView.isAttachedToWindow) return@runOnUiThread
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('daap:ink-recognition-result',{detail:JSON.parse($encoded)}));",
                null
            )
        }
    }

    private companion object {
        const val MAX_MESSAGE_CHARS = 2_000_000
        const val MAX_LINES = 80
        const val MAX_STROKES = 1_200
        const val MAX_POINTS = 25_000
        const val MAX_POINT_TIME_MS = 3_600_000L
    }

}

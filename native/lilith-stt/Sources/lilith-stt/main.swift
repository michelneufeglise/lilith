// lilith-stt: on-device speech-to-text for Lilith, using Apple's SpeechAnalyzer (macOS 26).
//
// The app captures the microphone itself and streams audio here, so this helper needs
// no permissions of its own. Protocol: one JSON object per line on stdin and stdout.
//
// in:  {"op":"locales"}
//      {"op":"prepare","locale":"en-US"}            install the on-device model ahead of time
//      {"op":"start","locale":"en-US","words":["Lilith","Alex"]}   words: names and terms to favour
//      {"op":"audio","pcm":"<base64 Int16 LE, mono, 16 kHz>"}
//      {"op":"stop"}                                 finish and return the final text
//      {"op":"cancel"}
// out: {"ev":"locales","locales":[...]}
//      {"ev":"preparing","progress":0.4}
//      {"ev":"ready","locale":"en_US"}
//      {"ev":"started"}
//      {"ev":"partial","text":"..."}
//      {"ev":"final","text":"..."}
//      {"ev":"error","message":"..."}

import AVFoundation
import Foundation
import Speech

let inputFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: 16_000, channels: 1, interleaved: false)!

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object), var line = String(data: data, encoding: .utf8) else { return }
    line += "\n"
    FileHandle.standardOutput.write(line.data(using: .utf8)!)
}

func fail(_ message: String) {
    emit(["ev": "error", "message": message])
}

/// SpeechTranscriber is Apple's newest model; DictationTranscriber covers more languages (Dutch, Swedish, Polish, …).
enum Engine {
    case speech(SpeechTranscriber)
    case dictation(DictationTranscriber)

    var module: any SpeechModule {
        switch self {
        case .speech(let t): return t
        case .dictation(let d): return d
        }
    }
}

actor Recognizer {
    private var engine: Engine?
    private var analyzer: SpeechAnalyzer?
    private var continuation: AsyncStream<AnalyzerInput>.Continuation?
    private var converter: AVAudioConverter?
    private var analyzerFormat: AVAudioFormat?
    private var resultsTask: Task<Void, Never>?
    private var finalized = ""
    private var volatile = ""

    func locales() async -> [String] {
        let speech = await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        let dictation = await DictationTranscriber.supportedLocales.map { $0.identifier(.bcp47) }
        return Set(speech + dictation).sorted()
    }

    /// Makes sure the on-device model for this language is installed.
    func prepare(_ identifier: String) async throws -> Engine {
        let wanted = Locale(identifier: identifier)
        let engine: Engine
        let locale: Locale
        if SpeechTranscriber.isAvailable, let l = await SpeechTranscriber.supportedLocale(equivalentTo: wanted) {
            locale = l
            engine = .speech(SpeechTranscriber(locale: l, preset: .progressiveTranscription))
        } else if let l = await DictationTranscriber.supportedLocale(equivalentTo: wanted) {
            locale = l
            engine = .dictation(DictationTranscriber(locale: l, preset: .progressiveShortDictation))
        } else {
            throw HelperError("Speech recognition on this Mac does not support \(identifier).")
        }
        // Apps reserve the languages they use; models for unreserved languages may not download.
        if await AssetInventory.status(forModules: [engine.module]) != .installed {
            _ = try? await AssetInventory.reserve(locale: locale)
        }
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [engine.module]) {
            emit(["ev": "preparing", "progress": 0])
            let progress = request.progress
            let observer = progress.observe(\.fractionCompleted) { p, _ in
                emit(["ev": "preparing", "progress": p.fractionCompleted])
            }
            try await request.downloadAndInstall()
            observer.invalidate()
        }
        emit(["ev": "ready", "locale": locale.identifier])
        return engine
    }

    func start(_ identifier: String, words: [String]) async throws {
        await cancel()
        let engine = try await prepare(identifier)
        let analyzer = SpeechAnalyzer(modules: [engine.module])
        if !words.isEmpty {
            let context = AnalysisContext()
            context.contextualStrings[.general] = words
            try await analyzer.setContext(context)
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [engine.module]) else {
            throw HelperError("No audio format is available for speech recognition.")
        }
        try await analyzer.prepareToAnalyze(in: format)
        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()

        self.engine = engine
        self.analyzer = analyzer
        self.continuation = continuation
        self.analyzerFormat = format
        self.converter = format == inputFormat ? nil : AVAudioConverter(from: inputFormat, to: format)
        self.finalized = ""
        self.volatile = ""

        resultsTask = Task { [weak self] in
            do {
                switch engine {
                case .speech(let t):
                    for try await result in t.results {
                        await self?.handle(text: String(result.text.characters), isFinal: result.isFinal)
                    }
                case .dictation(let d):
                    for try await result in d.results {
                        await self?.handle(text: String(result.text.characters), isFinal: result.isFinal)
                    }
                }
            } catch {
                fail("Recognition failed: \(error.localizedDescription)")
            }
        }
        try await analyzer.start(inputSequence: stream)
        emit(["ev": "started"])
    }

    private func handle(text: String, isFinal: Bool) {
        if isFinal {
            finalized += text
            volatile = ""
        } else {
            volatile = text
        }
        emit(["ev": "partial", "text": (finalized + volatile).trimmingCharacters(in: .whitespacesAndNewlines)])
    }

    func audio(_ base64: String) {
        guard let continuation, let data = Data(base64Encoded: base64), data.count >= 2 else { return }
        let frames = AVAudioFrameCount(data.count / 2)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: frames) else { return }
        buffer.frameLength = frames
        let out = buffer.floatChannelData![0]
        data.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for i in 0..<Int(frames) { out[i] = Float(Int16(littleEndian: samples[i])) / 32768 }
        }
        if let converted = convert(buffer) { continuation.yield(AnalyzerInput(buffer: converted)) }
    }

    private func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard let converter, let analyzerFormat else { return buffer }
        let ratio = analyzerFormat.sampleRate / inputFormat.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
        guard let output = AVAudioPCMBuffer(pcmFormat: analyzerFormat, frameCapacity: capacity) else { return nil }
        var fed = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
            if fed {
                status.pointee = .noDataNow
                return nil
            }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        if let error {
            fail("Audio conversion failed: \(error.localizedDescription)")
            return nil
        }
        return output
    }

    func stop() async {
        guard let analyzer else {
            emit(["ev": "final", "text": ""])
            return
        }
        continuation?.finish()
        do {
            try await analyzer.finalizeAndFinishThroughEndOfInput()
        } catch {
            fail("Could not finish recognition: \(error.localizedDescription)")
        }
        await resultsTask?.value
        let text = (finalized + volatile).trimmingCharacters(in: .whitespacesAndNewlines)
        reset()
        emit(["ev": "final", "text": text])
    }

    func cancel() async {
        continuation?.finish()
        if let analyzer { await analyzer.cancelAndFinishNow() }
        resultsTask?.cancel()
        reset()
    }

    private func reset() {
        engine = nil
        analyzer = nil
        continuation = nil
        converter = nil
        analyzerFormat = nil
        resultsTask = nil
    }
}

struct HelperError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

let recognizer = Recognizer()

for try await line in FileHandle.standardInput.bytes.lines {
    guard let data = line.data(using: .utf8),
          let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let op = message["op"] as? String else { continue }
    let locale = (message["locale"] as? String) ?? "en-US"
    switch op {
    case "audio":
        if let pcm = message["pcm"] as? String { await recognizer.audio(pcm) }
    case "start":
        let words = (message["words"] as? [String]) ?? []
        do { try await recognizer.start(locale, words: words) } catch { fail(error.localizedDescription) }
    case "stop":
        await recognizer.stop()
    case "cancel":
        await recognizer.cancel()
    case "prepare":
        do { _ = try await recognizer.prepare(locale) } catch { fail(error.localizedDescription) }
    case "locales":
        emit(["ev": "locales", "locales": await recognizer.locales()])
    default:
        fail("Unknown op \(op)")
    }
}

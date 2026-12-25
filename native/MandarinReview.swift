import Foundation
#if compiler(>=6.2) && canImport(Speech)
import AVFoundation
import Speech
#endif

// A short-lived helper, separate from the event tap and Accessibility process.
// Only raw 16 kHz mono PCM arrives on stdin. No paths, app names or hints.
enum MandarinReview {
    static func run() -> Never {
        #if compiler(>=6.2) && canImport(Speech)
        if #available(macOS 26, *) {
            Task.detached {
                do {
                    var input = Data()
                    while let chunk = try FileHandle.standardInput.read(upToCount: 64_000), !chunk.isEmpty {
                        guard input.count + chunk.count <= 32_000 * 30 else { exit(0) }
                        input.append(chunk)
                    }
                    guard input.count >= 3200, input.count.isMultiple(of: 2),
                          let result = try await analyze(input) else { exit(0) }
                    FileHandle.standardOutput.write(result)
                } catch { /* A missing model or unavailable analyzer simply skips the review. */ }
                exit(0)
            }
            dispatchMain()
        }
        #endif
        exit(0)
    }

    #if compiler(>=6.2) && canImport(Speech)
    private struct Part: Encodable {
        let text: String
        let confidence: Double
    }

    @available(macOS 26, *)
    private static func analyze(_ bytes: Data) async throws -> Data? {
        let locale = Locale(identifier: "zh_CN")
        // Never request language assets or fall back to a remote speech service.
        guard SpeechTranscriber.isAvailable,
              await SpeechTranscriber.installedLocales.contains(locale),
              let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000,
                                         channels: 1, interleaved: false) else { return nil }
        let speech = SpeechTranscriber(locale: locale, transcriptionOptions: [],
                                       reportingOptions: [.alternativeTranscriptions],
                                       attributeOptions: [.transcriptionConfidence, .audioTimeRange])
        let frames = AVAudioFrameCount(bytes.count / 2)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
              let samples = buffer.int16ChannelData?[0] else { return nil }
        buffer.frameLength = frames
        bytes.copyBytes(to: UnsafeMutableRawBufferPointer(start: samples, count: bytes.count))
        let analyzer = SpeechAnalyzer(modules: [speech])
        let results = Task {
            var parts: [Part] = []
            for try await result in speech.results {
                for run in result.text.runs {
                    parts.append(Part(text: String(result.text[run.range].characters),
                                      confidence: run.transcriptionConfidence ?? 0))
                }
            }
            return parts
        }
        defer { results.cancel() }
        let (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        input.yield(AnalyzerInput(buffer: buffer))
        input.finish()
        guard let end = try await analyzer.analyzeSequence(stream) else {
            await analyzer.cancelAndFinishNow()
            return nil
        }
        try await analyzer.finalizeAndFinish(through: end)
        return try JSONEncoder().encode(try await results.value)
    }
    #endif
}

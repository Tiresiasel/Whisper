import Foundation
import NaturalLanguage
import CryptoKit

// Only the serial worker accesses the models and cache. No asset downloads,
// persistence, or Accessibility calls. A late warm-up yields between candidates.
enum SemanticMatch {
    private static let worker = DispatchQueue(label: "Whisper.semantic", qos: .userInitiated)
    private static let chinese = NLEmbedding.wordEmbedding(for: .simplifiedChinese)
    private static let english = NLEmbedding.wordEmbedding(for: .english)
    private static let ignored = Set("""
        一下 这个 那个 就是 我们 他们 你们 这次 这篇 帮我 怎么 如何 刚才 刚刚 之前 之后 一个 一些 可以
        有没有 是否 哪里 多少 是不是 需要 帮忙 里面 什么 还有 上面 下面 为什么 然后 时候 还是 现在 再次
        觉得 希望 麻烦 看看 怎样 可能 如果 今天 昨天 明天 今晚 早上 下午 晚上 上午 中午 目前 这里 那里
        could would will need needs should please about than that this from with they their look have take what
        there when does like want wants doing where them into your some just more also been getting know these
        those then which here make again before after today tomorrow yesterday tonight morning afternoon evening
        """.split(whereSeparator: { $0.isWhitespace }).map(String.init))

    // Do not compare coordinates across languages. Combine the two unit
    // vectors with weights reflecting their shares of the meaningful words.
    private struct Vector {
        var parts: [NLLanguage: [Double]] = [:]
        func similarity(_ other: Vector) -> Double {
            var dot = 0.0, shared = false
            for (lang, part) in parts {
                guard let second = other.parts[lang], second.count == part.count else { continue }
                shared = true
                for i in part.indices { dot += part[i] * second[i] }
            }
            return shared && dot.isFinite ? min(1, max(0, dot)) : -1
        }
    }

    private static func vector(_ text: String) -> Vector? {
        var sums = [NLLanguage: [Double]](), counts = [NLLanguage: Int](), seen = Set<String>()
        func add(_ values: [Double], to sum: inout [Double]) {
            for i in values.indices { sum[i] += values[i] }
        }
        // Foundation preserves Chinese word boundaries even where the
        // utterance switches to English midway through a clause.
        text.enumerateSubstrings(in: text.startIndex..<text.endIndex, options: .byWords) { part, _, _, _ in
            guard let word = part?.lowercased(), let first = word.unicodeScalars.first,
                  !ignored.contains(word), seen.insert(word).inserted else { return }
            let lang: NLLanguage
            if (0x3400...0x9fff).contains(first.value), word.count >= 2 {
                lang = .simplifiedChinese
            } else if (97...122).contains(first.value), word.count >= 4 {
                lang = .english
            } else { return }
            let model = lang == .english ? english : chinese
            guard let values = model?.vector(for: word) else { return }
            add(values, to: &sums[lang, default: Array(repeating: 0, count: values.count)])
            counts[lang, default: 0] += 1
        }
        let total = counts.values.reduce(0, +)
        guard total >= 2 else { return nil }
        var result = Vector()
        for (lang, sum) in sums {
            let lengthSquared = sum.reduce(0) { $0 + $1 * $1 }
            guard lengthSquared > 0, lengthSquared.isFinite else { continue }
            let scale = sqrt(Double(counts[lang, default: 0]) / Double(total) / lengthSquared)
            result.parts[lang] = sum.map { $0 * scale }
        }
        return result.parts.isEmpty ? nil : result
    }

    // Keep only vectors keyed by opaque digests for the current candidate set.
    private static var generation = 0
    private static var cache = [SHA256.Digest: Vector]()
    private static func begin(_ texts: [String]) -> [SHA256.Digest] {
        generation += 1
        let current = generation
        guard !texts.isEmpty, texts.count <= 64, texts.allSatisfy({ $0.utf16.count <= 240 }) else {
            cache.removeAll()
            return []
        }
        let keys = texts.map { SHA256.hash(data: Data($0.utf8)) }
        let allowed = Set(keys)
        cache = cache.filter { allowed.contains($0.key) }
        worker.asyncAfter(deadline: .now() + 300) {
            if current == generation { cache.removeAll() }
        }
        return keys
    }

    static func prepare(_ texts: [String], completion: @escaping () -> Void) {
        worker.async {
            let keys = begin(texts), current = generation
            @Sendable func warm(_ index: Int) {
                guard current == generation, index < keys.count else {
                    DispatchQueue.main.async { completion() }
                    return
                }
                let key = keys[index]
                if cache[key] == nil { cache[key] = vector(texts[index]) ?? Vector() }
                worker.async { warm(index + 1) }
            }
            warm(0)
        }
    }

    static func score(_ text: String, candidates: [String], completion: @escaping ([Double]) -> Void) {
        worker.async {
            let keys = begin(candidates)
            guard !keys.isEmpty, text.utf16.count <= 240, let query = vector(text) else {
                DispatchQueue.main.async { completion(Array(repeating: -1, count: keys.count)) }
                return
            }
            // A cold or interrupted warm-up must not turn into an unbounded wait.
            let deadline = DispatchTime.now() + .milliseconds(8)
            let scores = keys.enumerated().map { index, key -> Double in
                if cache[key] == nil && DispatchTime.now() < deadline {
                    cache[key] = vector(candidates[index]) ?? Vector()
                }
                return cache[key].map(query.similarity) ?? -1
            }
            DispatchQueue.main.async { completion(scores) }
        }
    }
}

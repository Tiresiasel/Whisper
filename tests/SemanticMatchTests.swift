import Foundation
import NaturalLanguage

func checkSemanticMatch() {
    func wait<T>(_ start: (@escaping (T) -> Void) -> Void) -> T {
        var result: T?
        start { value in
            precondition(Thread.isMainThread && result == nil)
            result = value
        }
        let end = Date().addingTimeInterval(5)
        while result == nil && Date() < end {
            _ = RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.01))
        }
        guard let result else { fatalError("Semantic match did not return") }
        return result
    }
    func prepare(_ candidates: [String]) {
        wait { done in SemanticMatch.prepare(candidates) { done(()) } }
    }
    func scores(_ query: String, _ candidates: [String]) -> [Double] {
        wait { SemanticMatch.score(query, candidates: candidates, completion: $0) }
    }
    let zh = "请检查论文的假设是否成立。"
    let en = "Do you fancy dinner?"
    let mixed = "请审查这篇论文的假设和 research theory。"
    let candidates = [zh, "这篇研究里的理论论证有什么问题", "晚餐要在家吃饭还是叫外卖", en,
                      "I would like to have supper at an Italian restaurant.", "What does the weather forecast say?", mixed]
    prepare(candidates)
    let first = scores(zh, candidates), second = scores(en, candidates)
    precondition(first.count == candidates.count && second.count == first.count)
    precondition(first[3] == -1 && second[0] == -1)
    if NLEmbedding.wordEmbedding(for: .simplifiedChinese) != nil {
        precondition(first[0] > 0.999 && first[1] > first[2] && first[2] >= 0 && first[6] > 0)
    } else { precondition(first.allSatisfy { $0 == -1 }) }
    if NLEmbedding.wordEmbedding(for: .english) != nil {
        precondition(second[3] > 0.999 && second[4] > second[5])
    } else { precondition(second.allSatisfy { $0 == -1 }) }
    let reversed = scores(mixed, Array(candidates.reversed()))
    if first[0] > 0 || second[3] > 0 { precondition(reversed[0] > 0.999) }
    precondition(scores("明天这个", candidates).allSatisfy { $0 == -1 })
    precondition(scores("please do this tomorrow", candidates).allSatisfy { $0 == -1 })
    precondition(scores(zh, []).isEmpty)
    precondition(scores(zh, Array(repeating: zh, count: 65)).isEmpty)
    precondition(scores(zh, [String(repeating: "🥟", count: 121)]).isEmpty)
    precondition(scores(String(repeating: "a", count: 241), [zh]) == [-1])
    prepare([])
    precondition(scores(zh, [zh]) == [first[0]])
    // A new request can interrupt a warm-up without dropping either callback.
    let both: Bool = wait { done in
        var replies = 0
        func finished() {
            replies += 1
            if replies == 2 { done(true) }
        }
        SemanticMatch.prepare((0..<64).map { zh + String($0) }, completion: finished)
        SemanticMatch.prepare([], completion: finished)
    }
    precondition(both)
    print("PASS: local semantic vectors, mixed language, short inputs, ordering, bounds and cancellation")
}

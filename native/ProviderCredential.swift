import CryptoKit
import Foundation

// One invocation per save/load. Only private pipes carry data, never command-line
// arguments, shared input-monitor events, or the renderer's state.
enum ProviderCredential {
    struct Envelope: Codable {
        let deviceReference: Data
        let encapsulation: Data
        let ciphertext: Data
    }

    static func run(_ arguments: [String]) -> Never {
        guard #available(macOS 14, *), SecureEnclave.isAvailable else { exit(2) }
        if arguments == ["available"] { exit(0) }
        guard arguments.count == 2, ["api", "deepseek", "gemini", "chatgpt"].contains(arguments[1])
        else { exit(1) }
        let input = FileHandle.standardInput.readDataToEndOfFile()
        guard !input.isEmpty, input.count <= 2 * 1024 * 1024 else { exit(1) }
        do {
            let output = try transform(arguments[0], provider: arguments[1], input: input)
            FileHandle.standardOutput.write(output)
            exit(0)
        } catch { exit(1) }
    }

    @available(macOS 14, *)
    static func transform(_ action: String, provider: String, input: Data) throws -> Data {
        let info = Data("Whisper/v1/\(provider)".utf8)
        switch action {
        case "seal":
            let device = try SecureEnclave.P256.KeyAgreement.PrivateKey()
            var sender = try HPKE.Sender(recipientKey: device.publicKey,
                ciphersuite: .P256_SHA256_AES_GCM_256, info: info)
            let envelope = Envelope(deviceReference: device.dataRepresentation,
                encapsulation: sender.encapsulatedKey, ciphertext: try sender.seal(input))
            return try JSONEncoder().encode(envelope)
        case "open":
            let envelope = try JSONDecoder().decode(Envelope.self, from: input)
            let device = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: envelope.deviceReference)
            var recipient = try HPKE.Recipient(privateKey: device,
                ciphersuite: .P256_SHA256_AES_GCM_256, info: info, encapsulatedKey: envelope.encapsulation)
            return try recipient.open(envelope.ciphertext)
        default:
            throw CocoaError(.fileReadUnknown)
        }
    }
}

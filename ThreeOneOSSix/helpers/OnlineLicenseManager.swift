import Foundation
import Combine
import UIKit
import Security

// DARK RESET — Licencia ONLINE contra Cloudflare License Server PRO.
// Worker propio DARK RESET EXTERNAL V2. No depende de servidores anteriores.
private enum LicenseServerConfig {
    static let serverURL = "https://darkrest-api-v2.darkreset.workers.dev"
    static let keychainService = "com.darkreset.license.darkrest.v2"
    static var isConfigured: Bool {
        guard let url = URL(string: serverURL), url.scheme == "https",
              let host = url.host else { return false }
        return !host.hasSuffix(".invalid") && !host.isEmpty
    }
}

private enum OnlineLicenseVault {
    static func load(_ account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: LicenseServerConfig.keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }
    @discardableResult
    static func save(_ data: Data, account: String) -> Bool {
        let match: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: LicenseServerConfig.keychainService,
            kSecAttrAccount as String: account
        ]
        if SecItemUpdate(match as CFDictionary, [kSecValueData as String: data] as CFDictionary) == errSecSuccess {
            return true
        }
        var create = match
        create[kSecValueData as String] = data
        create[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(create as CFDictionary, nil) == errSecSuccess
    }
    static func remove(_ account: String) {
        let match: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: LicenseServerConfig.keychainService,
            kSecAttrAccount as String: account
        ]
        SecItemDelete(match as CFDictionary)
    }
}

private struct LicenseAPIResponse: Decodable {
    let ok: Bool
    let error: String?
    let token: String?
    let status: String?
    let plan: String?
    let expires_at: Int64?
    let server_time: Int64?
}

@MainActor
final class OnlineLicenseManager: ObservableObject {
    @Published private(set) var stateMessage = "Conectando con servidor de licencias..."
    @Published private(set) var isVerified = false
    @Published private(set) var planLabel = "Sin plan"
    @Published private(set) var expiryLabel = "Sin licencia"
    @Published private(set) var isChecking = false
    // Mientras se verifica una sesión previamente guardada, no mostrar el formulario de KEY.
    @Published private(set) var isRestoringSession = true
    // Una caída de red NO significa que la KEY se haya desactivado: ofrecer reintento.
    @Published private(set) var hasConnectionIssue = false
    private var validationTask: Task<Bool, Never>?
    private var sessionRevision = 0
    let deviceCode: String

    // Tokens solo desde Keychain; nunca se guardan en archivos ni logs.
    var cloudPatchServerURL: URL? { LicenseServerConfig.isConfigured ? URL(string: LicenseServerConfig.serverURL) : nil }
    var cloudPatchCredentials: (token: String, deviceCode: String)? {
        guard isVerified, let data = OnlineLicenseVault.load("server-session"),
              let token = String(data: data, encoding: .utf8), token.hasPrefix("BS1.") else { return nil }
        return (token: token, deviceCode: deviceCode)
    }

    // Cada permiso ON se revalida online, incluso si el estado anterior era activo.
    // Sin Internet y sin respuesta del servidor, la operación ON no se permite.
    var isActive: Bool { isVerified }

    init() {
        if let stored = OnlineLicenseVault.load("device-id"), stored.count == 16 {
            deviceCode = stored.map { String(format: "%02X", $0) }.joined()
        } else {
            let fresh = Data((0..<16).map { _ in UInt8.random(in: 0...255) })
            if OnlineLicenseVault.save(fresh, account: "device-id") {
                deviceCode = fresh.map { String(format: "%02X", $0) }.joined()
            } else {
                // Plan de contingencia si el Keychain no está disponible.
                deviceCode = UIDevice.current.identifierForVendor?.uuidString
                    .replacingOccurrences(of: "-", with: "").uppercased()
                    ?? "DISPOSITIVO-NO-DISPONIBLE"
            }
        }
        refresh()
    }

    func refresh() {
        // Evita comprobaciones duplicadas al iniciar, activar la escena o entrar en primer plano.
        guard !isChecking, validationTask == nil else { return }
        guard OnlineLicenseVault.load("server-session") != nil else {
            isVerified = false
            isRestoringSession = false
            hasConnectionIssue = false
            stateMessage = "Sin licencia. Introduce una KEY para activar."
            return
        }
        guard LicenseServerConfig.isConfigured else {
            isVerified = false
            isRestoringSession = false
            hasConnectionIssue = false
            stateMessage = "Falta configurar la dirección HTTPS del servidor en el proyecto."
            return
        }
        // Ya verificada: mantener las opciones visibles durante una revalidación.
        // En un arranque nuevo, esperar el resultado online antes de decidir la pantalla.
        isRestoringSession = !isVerified
        Task { _ = await authorizeOnline() }
    }

    func activate(_ key: String) async -> Bool {
        let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { stateMessage = "Introduce tu KEY."; return false }
        guard LicenseServerConfig.isConfigured else {
            stateMessage = "El administrador debe configurar SERVER_URL antes de distribuir la IPA."
            return false
        }
        guard !isChecking, validationTask == nil else { return false }
        isChecking = true
        hasConnectionIssue = false
        defer { isChecking = false }
        do {
            let result = try await request(path: "/api/v1/activate", payload: ["key": trimmed, "device_code": deviceCode])
            guard result.ok, result.status == "active", let token = result.token, token.hasPrefix("BS1.") else {
                stateMessage = message(for: result.error ?? result.status)
                return false
            }
            guard OnlineLicenseVault.save(Data(token.utf8), account: "server-session") else {
                stateMessage = "No se pudo guardar la sesión segura en Keychain."
                return false
            }
            sessionRevision += 1
            updateState(result)
            isRestoringSession = false
            hasConnectionIssue = false
            stateMessage = "¡Licencia validada por el servidor!"
            return true
        } catch {
            stateMessage = "No se pudo conectar con el servidor. Revisa Internet y vuelve a intentar."
            return false
        }
    }

    func authorizeOnline() async -> Bool {
        // Compartir una única comprobación en curso (arranque, reanudación y permisos ON).
        if let task = validationTask { return await task.value }
        let revision = sessionRevision
        let task = Task { await self.performOnlineCheck(expectedRevision: revision) }
        validationTask = task
        let authorized = await task.value
        validationTask = nil
        isRestoringSession = false
        return authorized
    }

    private func performOnlineCheck(expectedRevision: Int) async -> Bool {
        isChecking = true
        defer { isChecking = false }
        guard LicenseServerConfig.isConfigured else {
            isVerified = false
            hasConnectionIssue = false
            stateMessage = "El administrador debe configurar la URL del servidor."
            return false
        }
        guard let data = OnlineLicenseVault.load("server-session"),
              let session = String(data: data, encoding: .utf8),
              session.hasPrefix("BS1.") else {
            isVerified = false
            hasConnectionIssue = false
            stateMessage = "Introduce una nueva KEY para activar."
            return false
        }
        // NO invalidar la licencia antes de recibir respuesta: eso causaba que
        // reapareciera UNLOCK aun teniendo una sesión activa.
        do {
            let result = try await request(path: "/api/v1/check", payload: ["token": session, "device_code": deviceCode])
            guard expectedRevision == sessionRevision else { return false }
            guard result.ok, result.status == "active" else {
                isVerified = false
                hasConnectionIssue = false
                stateMessage = message(for: result.error ?? result.status)
                return false
            }
            updateState(result)
            hasConnectionIssue = false
            stateMessage = "Licencia verificada online."
            return true
        } catch {
            guard expectedRevision == sessionRevision else { return false }
            isVerified = false
            // No obligar a introducir de nuevo la KEY por una caída temporal de Internet.
            hasConnectionIssue = true
            stateMessage = "No se pudo comprobar la sesión. Conéctate a Internet y pulsa REINTENTAR."
            return false
        }
    }

    func removeLicense() {
        sessionRevision += 1
        OnlineLicenseVault.remove("server-session")
        isRestoringSession = false
        hasConnectionIssue = false
        isVerified = false
        planLabel = "Sin plan"
        expiryLabel = "Sin licencia"
        stateMessage = "Sesión eliminada del iPhone. La vinculación del servidor sigue vigente."
    }

    private func updateState(_ result: LicenseAPIResponse) {
        isVerified = true
        planLabel = result.plan ?? "PRO"
        if let seconds = result.expires_at {
            expiryLabel = Date(timeIntervalSince1970: TimeInterval(seconds))
                .formatted(date: .abbreviated, time: .shortened)
        } else {
            expiryLabel = "De por vida"
        }
    }

    private func message(for error: String?) -> String {
        switch error {
        case "revoked": return "Tu KEY ha sido revocada por el administrador."
        case "expired": return "Tu licencia venció. Solicita renovación."
        case "device_mismatch": return "Esta KEY pertenece a otro dispositivo."
        case "invalid_key": return "KEY incorrecta."
        case "invalid_token": return "Sesión inválida o reiniciada. Introduce nuevamente tu KEY."
        case "too_many_requests": return "Demasiados intentos. Intenta más tarde."
        default: return "El servidor no pudo validar la licencia."
        }
    }

    private func request(path: String, payload: [String: String]) async throws -> LicenseAPIResponse {
        guard let base = URL(string: LicenseServerConfig.serverURL),
              base.scheme == "https", base.host != nil,
              let url = URL(string: path, relativeTo: base)?.absoluteURL else {
            throw URLError(.badURL)
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        let (data, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...499).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return try JSONDecoder().decode(LicenseAPIResponse.self, from: data)
    }
}

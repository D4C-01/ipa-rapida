import WebKit
import SwiftUI
import UIKit
import AVFoundation
import AudioToolbox

/// Pantalla de acceso de Dark Reset.
struct LicenseActivationView: View {
    var onEnter: () -> Void = {}

    // Pega aquí la invitación de tu servidor cuando esté disponible.
    private let discordLink = "https://discord.gg/S5vEEUuPAn"
    @StateObject private var license = OnlineLicenseManager()
    @State private var isSubmitting = false
    @State private var serverMessage = "Comprobando licencia..."

    @Environment(\.openURL) private var openURL
    @SceneStorage("selectedTab") private var lastTab = -1
    var body: some View {
        NativeKeyScreen(message: serverMessage, isSubmitting: isSubmitting) { value in
            Task { await activate(value) }
        } discord: {
            if let url = URL(string: discordLink) { openURL(url) }
        } whatsapp: {
            if let url = URL(string: "https://wa.me/message/EC5TZXFMPRMMA1") { openURL(url) }
        }
        .background(Color.black.ignoresSafeArea())
        .task {
            if await license.authorizeOnline() { enterAfterValidation() }
            serverMessage = license.stateMessage
        }
    }

    @MainActor
    private func activate(_ value: String) async {
        guard !isSubmitting else { return }
        isSubmitting = true
        let accepted = await license.activate(value)
        isSubmitting = false
        serverMessage = license.stateMessage
        if accepted { enterAfterValidation() }
    }

    private func enterAfterValidation() {
        lastTab = AppSection.home.rawValue
        FiladelfiaActivationFeedback.shared.play()
        onEnter()
    }
}

private struct NativeKeyScreen: View {
    let message: String
    let isSubmitting: Bool
    let submit: (String) -> Void
    let discord: () -> Void
    let whatsapp: () -> Void
    @State private var key = ""
    @State private var showKey = false
    @State private var blueFlow = false

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            ZStack {
                Ellipse().fill(Color.blue.opacity(0.28)).frame(width: 300, height: 190)
                Ellipse().fill(Color(red: 0.03, green: 0.34, blue: 0.95).opacity(0.25)).frame(width: 240, height: 150).offset(x: 145, y: 55)
                Ellipse().fill(Color(red: 0.02, green: 0.18, blue: 0.65).opacity(0.22)).frame(width: 260, height: 170).offset(x: -125, y: 70)
            }
            .blur(radius: 72)
            .scaleEffect(blueFlow ? 1.18 : 0.86)
            .offset(x: blueFlow ? 65 : -65, y: blueFlow ? 150 : -110)
            .ignoresSafeArea()
            RadialGradient(colors: [Color.blue.opacity(0.38), Color(red: 0.02, green: 0.20, blue: 0.55).opacity(0.18), .clear], center: .bottomLeading, startRadius: 10, endRadius: 620)
                .ignoresSafeArea()
                .offset(x: blueFlow ? 90 : -100, y: blueFlow ? -80 : 80)
                .blur(radius: 18)
            RadialGradient(colors: [Color(red: 0.08, green: 0.42, blue: 1.0).opacity(0.30), .clear], center: .topTrailing, startRadius: 10, endRadius: 500)
                .ignoresSafeArea()
                .offset(x: blueFlow ? -80 : 90, y: blueFlow ? 80 : -60)
                .blur(radius: 24)
            ScrollView(showsIndicators: false) {
                VStack(spacing: 22) {
                    HStack(spacing: 12) {
                        Image("DarkResetLogo")
                            .resizable()
                            .scaledToFill()
                            .frame(width: 52, height: 52)
                            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
                        VStack(alignment: .leading, spacing: 3) {
                            Text("DARK RESET").font(.headline.weight(.heavy)).tracking(1.4).foregroundStyle(.white)
                            Text("TIENDA · ACCESO").font(.caption2.weight(.bold)).tracking(1.4).foregroundStyle(.white.opacity(0.55))
                        }
                        Spacer()
                        Button(action: discord) {
                            Label("Discord", systemImage: "bubble.left.and.bubble.right.fill")
                                .font(.subheadline.weight(.bold))
                                .foregroundStyle(.white)
                                .padding(.horizontal, 15).padding(.vertical, 12)
                                .background(Capsule().fill(Color(red: 0.345, green: 0.396, blue: 0.949)))
                                .shadow(color: Color(red: 0.345, green: 0.396, blue: 0.949).opacity(0.45), radius: 12, y: 5)
                        }
                    }

                    VStack(alignment: .leading, spacing: 18) {
                        Label("ACCESO CON CLAVE", systemImage: "lock.fill")
                            .font(.caption.weight(.heavy)).tracking(1.3)
                            .foregroundStyle(.white.opacity(0.62))
                            .padding(.horizontal, 12).padding(.vertical, 9)
                            .background(Capsule().fill(.white.opacity(0.10)))
                        Text("Ingresa tu clave")
                            .font(.system(size: 31, weight: .bold, design: .rounded))
                            .foregroundStyle(.white)
                        Text("Escribe tu clave para entrar a Dark Reset.")
                            .font(.body).foregroundStyle(.white.opacity(0.58))
                        Text("CLAVE DE ACCESO")
                            .font(.caption.weight(.heavy)).tracking(1.2)
                            .foregroundStyle(.white.opacity(0.62))
                        HStack(spacing: 12) {
                            Image(systemName: "key.fill").foregroundStyle(.white.opacity(0.70))
                            Group {
                                if showKey { TextField("Escribe tu clave", text: $key) }
                                else { SecureField("Escribe tu clave", text: $key) }
                            }
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            Button { showKey.toggle() } label: {
                                Image(systemName: showKey ? "eye.slash.fill" : "eye.fill")
                                    .foregroundStyle(.white.opacity(0.68))
                            }
                        }
                        .padding(.horizontal, 16).frame(height: 56)
                        .background(RoundedRectangle(cornerRadius: 17).fill(.white.opacity(0.06)))
                        .overlay(RoundedRectangle(cornerRadius: 17).stroke(.white.opacity(0.30), lineWidth: 1))
                        Button { submit(key) } label: {
                            HStack { Spacer(); Text(isSubmitting ? "Verificando…" : "Entrar").font(.headline.weight(.bold)); Image(systemName: "arrow.right"); Spacer() }
                        }
                        .foregroundStyle(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? .white.opacity(0.28) : .white)
                        .frame(height: 56)
                        .background {
                            RoundedRectangle(cornerRadius: 17)
                                .fill(key.isEmpty ? Color(white: 0.055) : Color(white: 0.12))
                                .overlay {
                                    RoundedRectangle(cornerRadius: 17)
                                        .strokeBorder(.white.opacity(key.isEmpty ? 0.10 : 0.30), lineWidth: 1)
                                }
                                .shadow(color: .black.opacity(0.7), radius: 12, y: 6)
                        }
                        .disabled(isSubmitting || key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        Label(message, systemImage: "info.circle")
                            .font(.caption).foregroundStyle(.white.opacity(0.48))
                    }
                    .padding(24)
                    .background(RoundedRectangle(cornerRadius: 28).fill(.white.opacity(0.055)))
                    .overlay(RoundedRectangle(cornerRadius: 28).stroke(.white.opacity(0.20), lineWidth: 1))

                    HStack(spacing: 14) {
                        Image(systemName: "phone.fill")
                            .font(.title2)
                            .foregroundStyle(Color.green.opacity(0.9))
                        VStack(alignment: .leading, spacing: 4) {
                            Text("¿Necesitas una Key?")
                                .font(.headline.weight(.bold)).foregroundStyle(.white)
                            Text("WhatsApp: +1 (809) 207-2262")
                                .font(.caption).foregroundStyle(.white.opacity(0.58))
                            Text("Vengo de tu External Dark Reset")
                                .font(.caption2).foregroundStyle(.white.opacity(0.42))
                        }
                        Spacer(minLength: 4)
                        Button(action: whatsapp) {
                            Image(systemName: "message.fill")
                                .font(.subheadline.weight(.bold))
                                .foregroundStyle(.white)
                                .frame(width: 36, height: 36)
                                .background(Circle().fill(Color(red: 0.10, green: 0.76, blue: 0.34)))
                                .shadow(color: Color.green.opacity(0.45), radius: 8)
                        }
                    }
                    .padding(16)
                    .background(RoundedRectangle(cornerRadius: 22).fill(.white.opacity(0.045)))
                    .overlay(RoundedRectangle(cornerRadius: 22).stroke(.white.opacity(0.14), lineWidth: 1))
                }
                .padding(.horizontal, 22).padding(.top, 28).padding(.bottom, 30)
            }
        }
        .onAppear {
            withAnimation(.easeInOut(duration: 2.8).repeatForever(autoreverses: true)) {
                blueFlow = true
            }
        }
    }
}


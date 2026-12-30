import Foundation

/// Public face of the update-check release gate. All version-comparison rules
/// live in `AppVersionComparison`; this type exposes them plus the
/// failure-reason classification consumed by the UI and diagnostics export.
enum AppUpdateChecker {
    /// Strips a leading `v` and surrounding whitespace from a version string.
    static func normalize(_ version: String) -> String {
        AppVersionComparison.normalize(version)
    }

    /// Returns true when `remote` is numerically newer than `local`.
    static func isNewer(_ remote: String, than local: String) -> Bool {
        AppVersionComparison.isNewer(remote, than: local)
    }

    enum FailureReason: Equatable {
        case offline
        case httpStatus(Int)

        var localizationKey: String {
            switch self {
            case .offline:
                return "update.failure.offline"
            case .httpStatus:
                return "update.failure.http"
            }
        }
    }
}

// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "lilith-stt",
    platforms: [.macOS("26.0")],
    targets: [
        .executableTarget(
            name: "lilith-stt",
            swiftSettings: [.swiftLanguageMode(.v5)]
        )
    ]
)

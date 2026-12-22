// swift-tools-version: 6.0
import Foundation
import PackageDescription

let cltTestingPluginDir = "/Library/Developer/CommandLineTools/usr/lib/swift/host/plugins/testing"
let testSwiftSettings: [SwiftSetting] = FileManager.default.fileExists(
    atPath: "\(cltTestingPluginDir)/libTestingMacros.dylib"
)
    ? [.unsafeFlags(["-plugin-path", cltTestingPluginDir])]
    : []

let package = Package(
    name: "Knotty",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "KnottyCore",
            targets: ["KnottyCore"]
        ),
        .executable(
            name: "Knotty",
            targets: ["Knotty"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/migueldeicaza/SwiftTerm.git", from: "1.21.0"),
    ],
    targets: [
        .target(
            name: "KnottyCore",
            path: "Sources/KnottyCore"
        ),
        .executableTarget(
            name: "Knotty",
            dependencies: [
                "KnottyCore",
                .product(name: "SwiftTerm", package: "SwiftTerm"),
            ],
            path: "Sources/KnottyApp"
        ),
        .testTarget(
            name: "KnottyCoreTests",
            dependencies: ["KnottyCore"],
            path: "Tests/KnottyCoreTests",
            swiftSettings: testSwiftSettings
        ),
    ]
)

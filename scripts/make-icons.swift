// Renders the SlopMedia icon (a bold X with glasses on top) to:
//   public/icon-96.png      glasses web app icon
//   macos/AppIcon.icns      menu bar app icon (Finder / Applications)
//   dist/icon-preview.png   1024px preview
// Run: npm run icons   (needs the Xcode Command Line Tools)
// The menu bar's monochrome version is drawn from the same geometry in macos/SlopMedia.swift.
import AppKit
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()

let cyan = CGColor(srgbRed: 0, green: 0.83, blue: 1, alpha: 1)
let white = CGColor(srgbRed: 0.96, green: 0.96, blue: 0.96, alpha: 1)

// Geometry in a unit square (origin bottom-left), shared with the menu bar icon.
func xPath(in s: CGFloat) -> CGPath {
    let p = CGMutablePath()
    p.move(to: CGPoint(x: 0.24 * s, y: 0.24 * s)); p.addLine(to: CGPoint(x: 0.76 * s, y: 0.76 * s))
    p.move(to: CGPoint(x: 0.24 * s, y: 0.76 * s)); p.addLine(to: CGPoint(x: 0.76 * s, y: 0.24 * s))
    return p
}

func glassesPath(in s: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let w = 0.25 * s, h = 0.19 * s, r = 0.07 * s, y = 0.41 * s
    p.addRoundedRect(in: CGRect(x: 0.215 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
    p.addRoundedRect(in: CGRect(x: 0.535 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
    // bridge
    p.move(to: CGPoint(x: 0.465 * s, y: 0.545 * s))
    p.addQuadCurve(to: CGPoint(x: 0.535 * s, y: 0.545 * s), control: CGPoint(x: 0.5 * s, y: 0.585 * s))
    // temples
    p.move(to: CGPoint(x: 0.215 * s, y: 0.575 * s)); p.addLine(to: CGPoint(x: 0.13 * s, y: 0.61 * s))
    p.move(to: CGPoint(x: 0.785 * s, y: 0.575 * s)); p.addLine(to: CGPoint(x: 0.87 * s, y: 0.61 * s))
    return p
}

func lensesPath(in s: CGFloat) -> CGPath {
    let p = CGMutablePath()
    let w = 0.25 * s, h = 0.19 * s, r = 0.07 * s, y = 0.41 * s
    p.addRoundedRect(in: CGRect(x: 0.215 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
    p.addRoundedRect(in: CGRect(x: 0.535 * s, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r)
    return p
}

func render(size px: Int, background: Bool) -> CGImage {
    let s = CGFloat(px)
    let ctx = CGContext(data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
                        space: CGColorSpace(name: CGColorSpace.sRGB)!,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)

    if background {
        // macOS-style rounded square, black (black is also transparent on the glasses).
        let inset = 0.1 * s
        let bg = CGPath(roundedRect: CGRect(x: inset, y: inset, width: s - 2 * inset, height: s - 2 * inset),
                        cornerWidth: 0.18 * s, cornerHeight: 0.18 * s, transform: nil)
        ctx.addPath(bg); ctx.setFillColor(CGColor(gray: 0.04, alpha: 1)); ctx.fillPath()
        ctx.addPath(bg); ctx.clip()
    }

    // The X
    ctx.addPath(xPath(in: s)); ctx.setStrokeColor(white); ctx.setLineWidth(0.12 * s); ctx.strokePath()

    // Knock out a gap around the glasses so they read clearly over the X.
    ctx.saveGState()
    ctx.setBlendMode(.clear)
    ctx.addPath(glassesPath(in: s)); ctx.setLineWidth(0.12 * s); ctx.strokePath()
    ctx.addPath(lensesPath(in: s)); ctx.fillPath()
    ctx.restoreGState()
    if background {
        ctx.saveGState()
        ctx.setBlendMode(.destinationOver)
        ctx.setFillColor(CGColor(gray: 0.04, alpha: 1)); ctx.fill(CGRect(x: 0, y: 0, width: s, height: s))
        ctx.restoreGState()
    }

    // Tinted lenses: the X shows through, dimmed.
    ctx.saveGState()
    ctx.addPath(lensesPath(in: s)); ctx.clip()
    ctx.addPath(xPath(in: s)); ctx.setStrokeColor(white.copy(alpha: 0.35)!); ctx.setLineWidth(0.12 * s); ctx.strokePath()
    ctx.restoreGState()

    // Frames
    ctx.addPath(glassesPath(in: s)); ctx.setStrokeColor(cyan); ctx.setLineWidth(0.045 * s); ctx.strokePath()
    return ctx.makeImage()!
}

func writePNG(_ image: CGImage, to url: URL) {
    try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
}

// Web app icon: the glasses need a PNG larger than 52x52.
writePNG(render(size: 96, background: false), to: root.appendingPathComponent("public/icon-96.png"))
writePNG(render(size: 1024, background: true), to: root.appendingPathComponent("dist/icon-preview.png"))

// macOS .icns via an iconset + iconutil.
let iconset = FileManager.default.temporaryDirectory.appendingPathComponent("SlopMedia-\(getpid()).iconset")
try? FileManager.default.removeItem(at: iconset)
try FileManager.default.createDirectory(at: iconset, withIntermediateDirectories: true)
for base in [16, 32, 128, 256, 512] {
    writePNG(render(size: base, background: true), to: iconset.appendingPathComponent("icon_\(base)x\(base).png"))
    writePNG(render(size: base * 2, background: true), to: iconset.appendingPathComponent("icon_\(base)x\(base)@2x.png"))
}
let icns = root.appendingPathComponent("macos/AppIcon.icns")
let task = Process()
task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
task.arguments = ["-c", "icns", iconset.path, "-o", icns.path]
try task.run()
task.waitUntilExit()
try? FileManager.default.removeItem(at: iconset)
print(task.terminationStatus == 0 ? "Wrote public/icon-96.png, macos/AppIcon.icns, dist/icon-preview.png" : "iconutil failed")

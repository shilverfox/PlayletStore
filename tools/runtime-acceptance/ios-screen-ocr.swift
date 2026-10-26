import Foundation
import Vision
import ImageIO

// Read-only OCR of a saved simulator screenshot; no application instrumentation.
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
  fatalError("Cannot open screenshot")
}
let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["en-US"]
request.usesLanguageCorrection = false
try VNImageRequestHandler(cgImage: image).perform([request])
let rows = (request.results ?? []).sorted {
  abs($0.boundingBox.midY - $1.boundingBox.midY) > 0.009
    ? $0.boundingBox.midY > $1.boundingBox.midY
    : $0.boundingBox.minX < $1.boundingBox.minX
}.compactMap { item -> [String: Any]? in
  guard let candidate = item.topCandidates(1).first else { return nil }
  return ["text": candidate.string, "confidence": candidate.confidence]
}
let data = try JSONSerialization.data(withJSONObject: rows, options: [.prettyPrinted, .sortedKeys])
FileHandle.standardOutput.write(data)

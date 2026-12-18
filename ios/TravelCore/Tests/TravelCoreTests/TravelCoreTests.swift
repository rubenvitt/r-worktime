import Foundation
import XCTest
@testable import TravelCore

final class ModelsTests: XCTestCase {
    func testNegativeValuesBecomeNil() {
        let sample = LocationSample(
            time: Date(timeIntervalSince1970: 0), latitude: 49, longitude: 8,
            accuracyM: 10, speedMps: -1, courseDeg: -1, altitudeM: -5
        )
        XCTAssertNil(sample.speedMps)
        XCTAssertNil(sample.courseDeg)
        XCTAssertEqual(sample.altitudeM, -5)
    }

    func testBatchEncodesLikeTheServerExpects() throws {
        let batch = MovementBatch(
            device: "iphone-1",
            points: [LocationSample(
                time: Date(timeIntervalSince1970: 1_781_622_180), latitude: 49.1, longitude: 8.6,
                kind: .visitArrival
            )],
            activities: [MotionSample(startTime: Date(timeIntervalSince1970: 1_781_622_000), activity: .automotive, confidence: 2)]
        )
        let json = try JSONSerialization.jsonObject(with: MovementBatch.encoder.encode(batch)) as? [String: Any]
        let point = (json?["points"] as? [[String: Any]])?.first
        XCTAssertEqual(point?["kind"] as? String, "visit_arrival")
        XCTAssertEqual(point?["time"] as? String, "2026-06-16T15:03:00Z")
        let activity = (json?["activities"] as? [[String: Any]])?.first
        XCTAssertEqual(activity?["activity"] as? String, "automotive")
        XCTAssertEqual(activity?["confidence"] as? Int, 2)
    }

    func testCollapseActivities() {
        let t = { (s: Double) in Date(timeIntervalSince1970: s) }
        let collapsed = collapseActivities([
            MotionSample(startTime: t(0), activity: .walking, confidence: 1),
            MotionSample(startTime: t(10), activity: .walking, confidence: 2),
            MotionSample(startTime: t(20), activity: .automotive, confidence: 2),
            MotionSample(startTime: t(30), activity: .automotive, confidence: 1),
            MotionSample(startTime: t(40), activity: .stationary, confidence: 2),
        ])
        XCTAssertEqual(collapsed.map(\.activity), [.walking, .automotive, .stationary])
        XCTAssertEqual(collapsed[0].confidence, 2)
    }
}

final class PointQueueTests: XCTestCase {
    private func tempFile() -> URL {
        FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathComponent("queue.json")
    }

    private func point(_ seconds: Double) -> LocationSample {
        LocationSample(time: Date(timeIntervalSince1970: seconds), latitude: 49, longitude: 8)
    }

    func testSurvivesRestartAndRemovesSentBatch() {
        let file = tempFile()
        let queue = PointQueue(file: file)
        queue.append(points: (0..<5).map { point(Double($0)) })
        let batch = queue.peek(device: "d", maxPoints: 3)
        XCTAssertEqual(batch.points.count, 3)

        let reopened = PointQueue(file: file)
        XCTAssertEqual(reopened.pointCount, 5)
        reopened.remove(batch)
        XCTAssertEqual(reopened.pointCount, 2)
        XCTAssertEqual(reopened.peek(device: "d").points.first?.time, Date(timeIntervalSince1970: 3))
    }

    func testDropsOldestBeyondLimit() {
        let queue = PointQueue(file: tempFile(), maxPoints: 3)
        queue.append(points: (0..<5).map { point(Double($0)) })
        XCTAssertEqual(queue.pointCount, 3)
        XCTAssertEqual(queue.peek(device: "d").points.first?.time, Date(timeIntervalSince1970: 2))
    }
}

final class TrackingPolicyTests: XCTestCase {
    private func sample(_ seconds: Double, speed: Double?) -> LocationSample {
        LocationSample(time: Date(timeIntervalSince1970: seconds), latitude: 49, longitude: 8, speedMps: speed)
    }

    func testStartsOnSpeedAndStopsAfterTenSlowMinutes() {
        var policy = TrackingPolicy()
        XCTAssertFalse(policy.observe(sample: sample(0, speed: 3)))
        XCTAssertTrue(policy.observe(sample: sample(10, speed: 20)))
        XCTAssertTrue(policy.observe(sample: sample(100, speed: 0)))
        XCTAssertTrue(policy.observe(sample: sample(100 + 9 * 60, speed: 0.5)))
        XCTAssertFalse(policy.observe(sample: sample(100 + 10 * 60, speed: 0)))
    }

    func testShortStopKeepsGpsOn() {
        var policy = TrackingPolicy()
        policy.observe(sample: sample(0, speed: 30))
        policy.observe(sample: sample(60, speed: 0))
        policy.observe(sample: sample(300, speed: 15))
        XCTAssertTrue(policy.observe(sample: sample(300 + 9 * 60, speed: 0)))
    }

    func testAutomotiveActivityStartsGps() {
        var policy = TrackingPolicy()
        XCTAssertFalse(policy.observe(activity: MotionSample(startTime: Date(), activity: .automotive, confidence: 0)))
        XCTAssertTrue(policy.observe(activity: MotionSample(startTime: Date(), activity: .automotive, confidence: 1)))
    }
}

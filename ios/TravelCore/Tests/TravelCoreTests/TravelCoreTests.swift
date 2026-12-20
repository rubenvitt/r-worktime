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

    func testParkingWithoutNewPointsStopsGps() {
        var policy = TrackingPolicy()
        policy.observe(sample: sample(0, speed: 30))
        // Mit Distanzfilter kommt im Stand kein Punkt mehr
        XCTAssertTrue(policy.tick(now: Date(timeIntervalSince1970: 9 * 60)))
        XCTAssertFalse(policy.tick(now: Date(timeIntervalSince1970: 10 * 60)))
    }

    func testWalkingActivityStopsGpsViaTick() {
        var policy = TrackingPolicy()
        let start = Date(timeIntervalSince1970: 0)
        policy.observe(activity: MotionSample(startTime: start, activity: .automotive, confidence: 2))
        policy.observe(activity: MotionSample(startTime: start.addingTimeInterval(60), activity: .walking, confidence: 2))
        XCTAssertTrue(policy.tick(now: start.addingTimeInterval(60 + 9 * 60)))
        XCTAssertFalse(policy.tick(now: start.addingTimeInterval(60 + 10 * 60)))
    }

    func testAutomotiveWithoutPointsWaitsLonger() {
        var policy = TrackingPolicy()
        let start = Date(timeIntervalSince1970: 0)
        policy.observe(activity: MotionSample(startTime: start, activity: .automotive, confidence: 2))
        XCTAssertTrue(policy.tick(now: start.addingTimeInterval(15 * 60)))
        XCTAssertFalse(policy.tick(now: start.addingTimeInterval(20 * 60)))
        // Neue Fahrt schaltet wieder ein
        XCTAssertTrue(policy.observe(activity: MotionSample(startTime: start.addingTimeInterval(30 * 60), activity: .automotive, confidence: 1)))
    }

    func testAutomotiveActivityStartsGps() {
        var policy = TrackingPolicy()
        XCTAssertFalse(policy.observe(activity: MotionSample(startTime: Date(), activity: .automotive, confidence: 0)))
        XCTAssertTrue(policy.observe(activity: MotionSample(startTime: Date(), activity: .automotive, confidence: 1)))
    }
}

final class TripTests: XCTestCase {
    let json = """
    {"success":true,"data":[{"id":"t1","source":"phone","vehicle":null,"mode":"train",
    "start":"2026-12-16T08:00:00+01:00","end":"2026-12-16T09:00:00+01:00","minutes":60,
    "distanceKm":120.1,"startName":"Bruchsal","endName":"Hauptstraße 3, 30880 Laatzen",
    "startPoint":{"lat":49,"lon":8.6},"endPoint":null,"purpose":"work","purposeBy":"auto",
    "modeBy":"auto","status":"booked","entryId":"e1","entryKind":"work",
    "booking":{"projectPath":"Work","start":"2026-12-16T08:00:00+01:00","end":"2026-12-16T09:00:00+01:00"}}]}
    """

    func testDecodesTripView() throws {
        let envelope = try APIDates.decoder.decode(Envelope<[Trip]>.self, from: Data(json.utf8))
        let trip = try XCTUnwrap(envelope.data?.first)
        XCTAssertEqual(trip.mode, .train)
        XCTAssertEqual(trip.route, "Bruchsal → Laatzen")
        XCTAssertEqual(trip.start, ISO8601DateFormatter().date(from: "2026-12-16T07:00:00Z"))
        XCTAssertEqual(trip.booking?.projectPath, "Work")
    }

    func testDecodesMillisecondDates() throws {
        let body = #"{"points":[{"device":"iPhone","time":"2026-12-16T07:00:00.000Z","latitude":49,"longitude":8.6,"accuracyM":5,"speedMps":null,"courseDeg":null,"altitudeM":null,"kind":"location"}],"activities":[],"truncated":false}"#
        let movement = try APIDates.decoder.decode(Movement.self, from: Data(body.utf8))
        XCTAssertEqual(movement.points.count, 1)
    }

    func testStopsInRoute() {
        let t0 = Date(timeIntervalSince1970: 1_000_000)
        func p(_ minute: Double, _ lat: Double, _ speed: Double) -> MovementPoint {
            MovementPoint(time: t0.addingTimeInterval(minute * 60), latitude: lat, longitude: 8.6, speedMps: speed)
        }
        let route = [p(0, 49, 0), p(5, 49.05, 30), p(10, 49.1, 0), p(14, 49.1001, 0), p(18, 49.1, 0.5),
                     p(22, 49.15, 30), p(30, 49.2, 0)]
        let found = stops(in: route)
        XCTAssertEqual(found.count, 1)
        XCTAssertEqual(found.first?.minutes, 8)
    }

    func testTotalsIgnoreIgnoredTrips() throws {
        var trips = try XCTUnwrap(APIDates.decoder.decode(Envelope<[Trip]>.self, from: Data(json.utf8)).data)
        var ignored = trips[0]
        ignored.purpose = .ignore
        trips.append(ignored)
        let totals = TripTotals(trips)
        XCTAssertEqual(totals.count, 1)
        XCTAssertEqual(totals.kmByMode[.train], 120.1)
        XCTAssertEqual(totals.durationText, "1:00 h")
    }
}

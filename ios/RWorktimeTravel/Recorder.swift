import CoreLocation
import CoreMotion
import Foundation
import Observation
import TravelCore

/// Sammelt Standort und Bewegungsart.
///
/// Immer an (kaum Akku): Significant Location Changes und Visits. Sie wecken die App
/// auch, wenn iOS sie beendet hat. Genaues GPS nur unterwegs (siehe `TrackingPolicy`).
/// Bewegungsarten holt die App aus dem Verlauf von Core Motion (bis 7 Tage zurück),
/// die Live-Meldungen steuern nur das GPS.
@MainActor
@Observable
final class Recorder: NSObject {
    static let shared = Recorder()

    private(set) var authorization: CLAuthorizationStatus = .notDetermined
    private(set) var precise = false
    private(set) var lastPoint: LocationSample?
    private(set) var pending = 0
    private(set) var recording = Settings.recording
    /// Zum Neuzeichnen nach einem Upload
    private(set) var revision = 0

    private let manager = CLLocationManager()
    private let motion = CMMotionActivityManager()
    @ObservationIgnored private var policy = TrackingPolicy()
    /// Prüft im Minutentakt, ob das GPS aus kann (im Stand kommt sonst kein Ereignis)
    @ObservationIgnored private var ticker: Task<Void, Never>?
    let queue: PointQueue
    let uploader: Uploader

    override private init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        queue = PointQueue(file: support.appending(path: "movement-queue.json"))
        uploader = Uploader(queue: queue)
        super.init()
        manager.delegate = self
        manager.pausesLocationUpdatesAutomatically = false
        manager.activityType = .otherNavigation
        authorization = manager.authorizationStatus
        pending = queue.pointCount + queue.activityCount
        uploader.onChange = { [weak self] in self?.refresh() }
    }

    /// Beim Start der App, auch wenn iOS sie im Hintergrund für einen Standort weckt.
    func resume() {
        guard recording else { return }
        startMonitoring()
        setPrecise(policy.tick(now: Date()))
    }

    func setRecording(_ on: Bool) {
        recording = on
        Settings.recording = on
        if on {
            if manager.authorizationStatus == .notDetermined {
                manager.requestAlwaysAuthorization()
            }
            startMonitoring()
        } else {
            manager.stopMonitoringSignificantLocationChanges()
            manager.stopMonitoringVisits()
            policy = TrackingPolicy()
            setPrecise(false)
            motion.stopActivityUpdates()
        }
    }

    func requestAlways() {
        manager.requestAlwaysAuthorization()
    }

    func uploadNow() {
        collectMotionHistory()
        uploader.flushIfDue(force: true)
    }

    private func startMonitoring() {
        guard CLLocationManager.significantLocationChangeMonitoringAvailable() else { return }
        manager.allowsBackgroundLocationUpdates = true
        // Kein blaues Symbol in der Statusleiste: Die App hat „Immer“ und muss nicht
        // zeigen, dass sie im Hintergrund misst
        manager.showsBackgroundLocationIndicator = false
        manager.startMonitoringSignificantLocationChanges()
        manager.startMonitoringVisits()
        if CMMotionActivityManager.isActivityAvailable() {
            motion.startActivityUpdates(to: .main) { [weak self] activity in
                guard let activity, let sample = Recorder.sample(activity) else { return }
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.setPrecise(self.policy.observe(activity: sample))
                }
            }
        }
        collectMotionHistory()
    }

    private func setPrecise(_ on: Bool) {
        guard on != precise else { return }
        precise = on
        if on {
            manager.desiredAccuracy = kCLLocationAccuracyBest
            manager.distanceFilter = 50
            manager.startUpdatingLocation()
            startTicker()
        } else {
            ticker?.cancel()
            ticker = nil
            manager.stopUpdatingLocation()
        }
    }

    private func startTicker() {
        ticker?.cancel()
        ticker = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(60))
                guard let self, !Task.isCancelled else { return }
                self.setPrecise(self.policy.tick(now: Date()))
            }
        }
    }

    /// Bewegungsarten seit der letzten Abfrage; Core Motion hält 7 Tage vor.
    private func collectMotionHistory() {
        guard CMMotionActivityManager.isActivityAvailable() else { return }
        let now = Date()
        let weekAgo = now.addingTimeInterval(-7 * 24 * 3600 + 60)
        let from = max(Settings.motionQueriedUntil ?? weekAgo, weekAgo)
        guard now.timeIntervalSince(from) > 60 else { return }
        motion.queryActivityStarting(from: from, to: now, to: .main) { [weak self] activities, _ in
            guard let activities else { return }
            let samples = collapseActivities(activities.compactMap(Recorder.sample))
            MainActor.assumeIsolated {
                guard let self else { return }
                self.queue.append(activities: samples)
                Settings.motionQueriedUntil = now
                self.refresh()
            }
        }
    }

    private func refresh() {
        pending = queue.pointCount + queue.activityCount
        revision += 1
    }

    private func store(_ samples: [LocationSample]) {
        guard !samples.isEmpty else { return }
        queue.append(points: samples)
        lastPoint = samples.last
        refresh()
        collectMotionHistory()
        uploader.flushIfDue()
    }

    nonisolated static func sample(_ activity: CMMotionActivity) -> MotionSample? {
        let kind: MotionSample.Activity
        if activity.automotive {
            kind = .automotive
        } else if activity.cycling {
            kind = .cycling
        } else if activity.running {
            kind = .running
        } else if activity.walking {
            kind = .walking
        } else if activity.stationary {
            kind = .stationary
        } else if activity.unknown {
            kind = .unknown
        } else {
            return nil
        }
        return MotionSample(startTime: activity.startDate, activity: kind, confidence: activity.confidence.rawValue)
    }

    nonisolated static func sample(_ location: CLLocation) -> LocationSample {
        LocationSample(
            time: location.timestamp,
            latitude: location.coordinate.latitude,
            longitude: location.coordinate.longitude,
            accuracyM: location.horizontalAccuracy,
            speedMps: location.speed,
            courseDeg: location.course,
            altitudeM: location.verticalAccuracy >= 0 ? location.altitude : nil
        )
    }
}

extension Recorder: CLLocationManagerDelegate {
    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            self.authorization = status
            if self.recording, status == .authorizedAlways || status == .authorizedWhenInUse {
                self.startMonitoring()
            }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let samples = locations
            .filter { $0.horizontalAccuracy >= 0 && $0.horizontalAccuracy <= 1500 }
            .map(Recorder.sample)
        Task { @MainActor in
            for sample in samples {
                self.setPrecise(self.policy.observe(sample: sample))
            }
            self.store(samples)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didVisit visit: CLVisit) {
        var samples: [LocationSample] = []
        let accuracy = visit.horizontalAccuracy
        if visit.arrivalDate != .distantPast {
            samples.append(LocationSample(
                time: visit.arrivalDate, latitude: visit.coordinate.latitude,
                longitude: visit.coordinate.longitude, accuracyM: accuracy, kind: .visitArrival
            ))
        }
        if visit.departureDate != .distantFuture {
            samples.append(LocationSample(
                time: visit.departureDate, latitude: visit.coordinate.latitude,
                longitude: visit.coordinate.longitude, accuracyM: accuracy, kind: .visitDeparture
            ))
        }
        Task { @MainActor in self.store(samples) }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // kCLErrorLocationUnknown ist vorübergehend; alles andere zeigt der Status
    }
}

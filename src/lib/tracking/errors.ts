/** Fachlicher Fehler der Erfassung; die Routen antworten mit status. */
export class TrackingError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

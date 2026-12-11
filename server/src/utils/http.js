export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (what) => new HttpError(404, `${what} not found`);

/** Today's date (YYYY-MM-DD) in the plant's time zone, so "today" never shifts at midnight UTC. */
export function today(tz = process.env.APP_TIMEZONE || 'Asia/Kolkata') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
}

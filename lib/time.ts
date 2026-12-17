const IST = 5.5 * 3_600_000;

/** Calendar day in India, YYYY-MM-DD. */
export const istDay = (t: number) => new Date(t + IST).toISOString().slice(0, 10);

/** 15:30 IST (NSE close) on the Indian calendar day containing t. */
export const nseClose = (t: number) => new Date(`${istDay(t)}T15:30:00+05:30`).getTime();

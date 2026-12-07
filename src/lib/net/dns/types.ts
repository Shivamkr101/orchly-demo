export type Resolved = { address: string; family: number };

/** DNS as the server code needs it, on every runtime. */
export interface Dns {
  /** Every A and AAAA address of a host. Throws when the lookup fails. */
  resolve(host: string): Promise<Resolved[]>;
  /**
   * The PTR hostnames of an IP, without the trailing dot. Empty when the IP has none (an answer);
   * throws when the lookup itself failed (no answer).
   */
  reverse(ip: string): Promise<string[]>;
}

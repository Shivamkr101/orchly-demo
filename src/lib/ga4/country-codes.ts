/**
 * ISO 3166-1 alpha-2 → alpha-3 (lowercase) map. GA4's `countryId` dimension is alpha-2 ('US'); GSC stores
 * country as lowercase alpha-3 ('usa'). We normalize GA4 → alpha-3 at ingest so GA4 and GSC country rows
 * share an identical join key in the combined dashboard. Unknown codes fall back to lowercased alpha-2.
 */
const ALPHA2_TO_ALPHA3: Record<string, string> = {
  AF: 'afg', AX: 'ala', AL: 'alb', DZ: 'dza', AS: 'asm', AD: 'and', AO: 'ago', AI: 'aia', AQ: 'ata', AG: 'atg',
  AR: 'arg', AM: 'arm', AW: 'abw', AU: 'aus', AT: 'aut', AZ: 'aze', BS: 'bhs', BH: 'bhr', BD: 'bgd', BB: 'brb',
  BY: 'blr', BE: 'bel', BZ: 'blz', BJ: 'ben', BM: 'bmu', BT: 'btn', BO: 'bol', BQ: 'bes', BA: 'bih', BW: 'bwa',
  BV: 'bvt', BR: 'bra', IO: 'iot', BN: 'brn', BG: 'bgr', BF: 'bfa', BI: 'bdi', CV: 'cpv', KH: 'khm', CM: 'cmr',
  CA: 'can', KY: 'cym', CF: 'caf', TD: 'tcd', CL: 'chl', CN: 'chn', CX: 'cxr', CC: 'cck', CO: 'col', KM: 'com',
  CG: 'cog', CD: 'cod', CK: 'cok', CR: 'cri', CI: 'civ', HR: 'hrv', CU: 'cub', CW: 'cuw', CY: 'cyp', CZ: 'cze',
  DK: 'dnk', DJ: 'dji', DM: 'dma', DO: 'dom', EC: 'ecu', EG: 'egy', SV: 'slv', GQ: 'gnq', ER: 'eri', EE: 'est',
  SZ: 'swz', ET: 'eth', FK: 'flk', FO: 'fro', FJ: 'fji', FI: 'fin', FR: 'fra', GF: 'guf', PF: 'pyf', TF: 'atf',
  GA: 'gab', GM: 'gmb', GE: 'geo', DE: 'deu', GH: 'gha', GI: 'gib', GR: 'grc', GL: 'grl', GD: 'grd', GP: 'glp',
  GU: 'gum', GT: 'gtm', GG: 'ggy', GN: 'gin', GW: 'gnb', GY: 'guy', HT: 'hti', HM: 'hmd', VA: 'vat', HN: 'hnd',
  HK: 'hkg', HU: 'hun', IS: 'isl', IN: 'ind', ID: 'idn', IR: 'irn', IQ: 'irq', IE: 'irl', IM: 'imn', IL: 'isr',
  IT: 'ita', JM: 'jam', JP: 'jpn', JE: 'jey', JO: 'jor', KZ: 'kaz', KE: 'ken', KI: 'kir', KP: 'prk', KR: 'kor',
  KW: 'kwt', KG: 'kgz', LA: 'lao', LV: 'lva', LB: 'lbn', LS: 'lso', LR: 'lbr', LY: 'lby', LI: 'lie', LT: 'ltu',
  LU: 'lux', MO: 'mac', MG: 'mdg', MW: 'mwi', MY: 'mys', MV: 'mdv', ML: 'mli', MT: 'mlt', MH: 'mhl', MQ: 'mtq',
  MR: 'mrt', MU: 'mus', YT: 'myt', MX: 'mex', FM: 'fsm', MD: 'mda', MC: 'mco', MN: 'mng', ME: 'mne', MS: 'msr',
  MA: 'mar', MZ: 'moz', MM: 'mmr', NA: 'nam', NR: 'nru', NP: 'npl', NL: 'nld', NC: 'ncl', NZ: 'nzl', NI: 'nic',
  NE: 'ner', NG: 'nga', NU: 'niu', NF: 'nfk', MK: 'mkd', MP: 'mnp', NO: 'nor', OM: 'omn', PK: 'pak', PW: 'plw',
  PS: 'pse', PA: 'pan', PG: 'png', PY: 'pry', PE: 'per', PH: 'phl', PN: 'pcn', PL: 'pol', PT: 'prt', PR: 'pri',
  QA: 'qat', RE: 'reu', RO: 'rou', RU: 'rus', RW: 'rwa', BL: 'blm', SH: 'shn', KN: 'kna', LC: 'lca', MF: 'maf',
  PM: 'spm', VC: 'vct', WS: 'wsm', SM: 'smr', ST: 'stp', SA: 'sau', SN: 'sen', RS: 'srb', SC: 'syc', SL: 'sle',
  SG: 'sgp', SX: 'sxm', SK: 'svk', SI: 'svn', SB: 'slb', SO: 'som', ZA: 'zaf', GS: 'sgs', SS: 'ssd', ES: 'esp',
  LK: 'lka', SD: 'sdn', SR: 'sur', SJ: 'sjm', SE: 'swe', CH: 'che', SY: 'syr', TW: 'twn', TJ: 'tjk', TZ: 'tza',
  TH: 'tha', TL: 'tls', TG: 'tgo', TK: 'tkl', TO: 'ton', TT: 'tto', TN: 'tun', TR: 'tur', TM: 'tkm', TC: 'tca',
  TV: 'tuv', UG: 'uga', UA: 'ukr', AE: 'are', GB: 'gbr', US: 'usa', UM: 'umi', UY: 'ury', UZ: 'uzb', VU: 'vut',
  VE: 'ven', VN: 'vnm', VG: 'vgb', VI: 'vir', WF: 'wlf', EH: 'esh', YE: 'yem', ZM: 'zmb', ZW: 'zwe',
};

export function toAlpha3(alpha2: string): string {
  if (!alpha2) return '';
  return ALPHA2_TO_ALPHA3[alpha2.toUpperCase()] ?? alpha2.toLowerCase();
}

const ALPHA3_TO_ALPHA2: Record<string, string> = Object.fromEntries(
  Object.entries(ALPHA2_TO_ALPHA3).map(([a2, a3]) => [a3, a2]),
);

/** The way back, for the places that store alpha-3 and need a flag or a country name. */
export function toAlpha2(alpha3: string): string {
  if (!alpha3) return '';
  return ALPHA3_TO_ALPHA2[alpha3.toLowerCase()] ?? alpha3.toUpperCase();
}

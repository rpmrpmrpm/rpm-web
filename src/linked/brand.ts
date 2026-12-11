// The colours and logo of each storage provider, for the folder picker. p1 is the main colour (ticks,
// the chosen row), p2 a lighter one (the total bar, small marks), glow a soft ring around a tick, and head
// the gradient laid over the vinyl band at the top of the window.

import dropbox from '../design/images/linked/dropbox.svg';
import googledrive from '../design/images/linked/googledrive.svg';
import onedrive from '../design/images/linked/onedrive.svg';

export interface ProviderBrand {
  // The URL of the logo, or null for a provider without one.
  logo: string | null;
  p1: string;
  p2: string;
  glow: string;
  head: string;
}

const BRANDS: Record<string, ProviderBrand> = {
  dropbox: {
    logo: dropbox,
    p1: '#0061fe',
    p2: '#5b9bff',
    glow: 'rgb(0 97 254 / 0.3)',
    head: 'linear-gradient(90deg, rgb(0 97 254 / 0.62), rgb(0 97 254 / 0.2) 55%, transparent)',
  },
  onedrive: {
    logo: onedrive,
    p1: '#0f78d4',
    p2: '#28a8ea',
    glow: 'rgb(15 120 212 / 0.3)',
    head: 'linear-gradient(90deg, rgb(15 120 212 / 0.55), rgb(40 168 234 / 0.18) 55%, transparent)',
  },
  googledrive: {
    logo: googledrive,
    p1: '#1a73e8',
    p2: '#34a853',
    glow: 'rgb(26 115 232 / 0.3)',
    head: 'linear-gradient(90deg, rgb(26 115 232 / 0.42), rgb(52 168 83 / 0.22) 35%, rgb(251 188 4 / 0.12) 60%, transparent 85%)',
  },
};

const PLAIN: ProviderBrand = {
  logo: null,
  p1: '#5f7f99',
  p2: '#9bb7cc',
  glow: 'rgb(95 127 153 / 0.3)',
  head: 'linear-gradient(90deg, rgb(0 0 0 / 0.3), transparent)',
};

export const brandOf = (provider: string): ProviderBrand => BRANDS[provider] ?? PLAIN;

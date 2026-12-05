import type { StarterPack } from '../types/catalog';

export const STARTER_PACKS: StarterPack[] = [
  {
    id: 'new-laptop',
    kicker: 'CURATED BUNDLE',
    title: 'New Laptop Essentials',
    subtitle: 'Everything you need on a fresh Windows install',
    ambientGlow: 'radial-gradient(ellipse 80% 60% at 85% 0%, rgba(148, 163, 184, 0.11) 0%, transparent 70%)',
    appIds: ['googlechrome', 'bitwarden', '7zip', 'vlc'],
  },
  {
    id: 'win-superchargers',
    kicker: 'CURATED BUNDLE',
    title: 'Windows Superchargers',
    subtitle: 'Power-user tools that make Windows feel magical',
    ambientGlow: 'radial-gradient(ellipse 80% 60% at 85% 0%, rgba(214, 211, 209, 0.10) 0%, transparent 70%)',
    appIds: ['powertoys', 'everything', 'sharex'],
  },
  {
    id: 'creator-suite',
    kicker: 'CURATED BUNDLE',
    title: 'Creator Suite',
    subtitle: 'Stream, record, edit, and enhance your creative work',
    ambientGlow: 'radial-gradient(ellipse 80% 60% at 85% 0%, rgba(52, 211, 153, 0.09) 0%, transparent 70%)',
    appIds: ['obs', 'audacity', 'handbrake', 'upscayl'],
  },
];

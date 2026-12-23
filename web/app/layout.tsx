import type { Metadata } from 'next';
import 'leaflet/dist/leaflet.css';
import './globals.css';

export const metadata: Metadata = {
  title: 'Community Plate',
  description: 'A community network for rescuing and redistributing surplus food.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><head>
    <script dangerouslySetInnerHTML={{__html:`
      if(new URLSearchParams(location.search).get('page')==='explore'){
        window.plateFeed=fetch('/api/v1/donations').then(r=>r.ok?r.json():null).catch(()=>null);
      }
    `}} />
  </head><body>{children}</body></html>;
}

import { createRoot } from 'react-dom/client';
import { PlayerProvider } from './state';
import { Library } from './features/Library';
import { Widget } from './features/Widget';
import { QuickSearch } from './features/QuickSearch';
import './styles.css';

const view = new URLSearchParams(location.search).get('view');
const root = document.getElementById('root');
if (!root) throw new Error('Application root not found.');
createRoot(root).render(
  <PlayerProvider>
    {view === 'widget' ? (
      <Widget />
    ) : view === 'search' ? (
      <QuickSearch />
    ) : (
      <Library />
    )}
  </PlayerProvider>,
);

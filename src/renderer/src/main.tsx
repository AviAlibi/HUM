import { createRoot } from 'react-dom/client';
import { PlayerProvider } from './app/PlayerProvider';
import { Library } from './windows/Library';
import { Widget } from './windows/Widget';
import { QuickSearch } from './windows/QuickSearch';
import './styles/index.css';

const view = new URLSearchParams(location.search).get('view');
const root = document.getElementById('root');
if (!root) throw new Error('Application root not found.');
createRoot(root).render(
  <PlayerProvider hideToasts={view === 'widget'}>
    {view === 'widget' ? (
      <Widget />
    ) : view === 'search' ? (
      <QuickSearch />
    ) : (
      <Library />
    )}
  </PlayerProvider>,
);

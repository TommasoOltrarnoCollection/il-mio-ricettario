import { createRoot } from 'react-dom/client';
import { LabApp } from './LabApp';
import '../styles/brace.css';
import '../styles/lab.css';

// The private lab never registers or talks to the public service worker cache.
if (window.top === window.self) createRoot(document.getElementById('root')!).render(<LabApp />);

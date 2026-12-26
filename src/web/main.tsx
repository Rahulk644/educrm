import { createRoot } from 'react-dom/client';
import './styles.css';
import { App } from './App.tsx';
import { Crash } from './Crash.tsx';

createRoot(document.getElementById('root')!).render(<Crash><App /></Crash>);

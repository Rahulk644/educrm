import { createRoot } from 'react-dom/client';
import '../web/styles.css';
import './student.css';
import { Chat, Enquiry } from './Chat.tsx';
import { VideoJoin } from './VideoJoin.tsx';

// Pages for students, served by the public gateway: /  enquiry form, /chat  website chat, /v/<token>  video call.
const token = location.pathname.match(/^\/v\/(\w+)$/)?.[1];
const page = token ? <VideoJoin token={token} /> : location.pathname === '/chat' ? <Chat /> : <Enquiry />;
createRoot(document.getElementById('root')!).render(<main className="student-page">{page}</main>);

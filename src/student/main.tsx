import { createRoot } from 'react-dom/client';
import '../web/styles.css';
import './student.css';
import { Chat, Enquiry } from './Chat.tsx';
import { VideoJoin } from './VideoJoin.tsx';

// Pages for students, served by the public gateway: /  enquiry form, /chat  website chat, /v/<token>  video call.
// A link copied with a full stop after it still opens. A cut-off one says that it has ended.
const token = location.pathname.match(/^\/v\/(\w*)/)?.[1];
const page = token !== undefined ? <VideoJoin token={token} /> : location.pathname === '/chat' ? <Chat /> : <Enquiry />;
createRoot(document.getElementById('root')!).render(<main className="student-page">{page}</main>);

// Made-up people and conversations. No name, number or address here belongs to anyone real:
// phone numbers start +91 00000, which no operator can assign, and emails use example.com.

export const PROGRAMMES = ['B.Tech CSE', 'BCA', 'BBA', 'B.Com (Hons)', 'B.Des', 'MBA', 'MCA'];

export const TEAMS = [
  { id: 'team_ug', name: 'Undergraduate' },
  { id: 'team_pg', name: 'Postgraduate' },
];

export const STAFF: { id: string; name: string; role: 'counsellor' | 'lead' | 'manager'; team: string | null; programmes: string[]; languages: string[] }[] = [
  { id: 'usr_priya', name: 'Priya Nair', role: 'counsellor', team: 'team_ug', programmes: ['BBA', 'B.Com (Hons)'], languages: ['English', 'Hindi', 'Malayalam'] },
  { id: 'usr_arjun', name: 'Arjun Mehta', role: 'lead', team: 'team_ug', programmes: [], languages: ['English', 'Hindi', 'Gujarati'] },
  { id: 'usr_kavita', name: 'Kavita Rao', role: 'manager', team: null, programmes: [], languages: ['English', 'Hindi', 'Kannada'] },
  { id: 'usr_meera', name: 'Meera Krishnan', role: 'lead', team: 'team_pg', programmes: [], languages: ['English', 'Tamil'] },
  { id: 'usr_imran', name: 'Imran Sheikh', role: 'counsellor', team: 'team_ug', programmes: ['B.Tech CSE', 'BCA'], languages: ['English', 'Hindi', 'Marathi'] },
  { id: 'usr_sneha', name: 'Sneha Kulkarni', role: 'counsellor', team: 'team_ug', programmes: ['B.Tech CSE', 'B.Des'], languages: ['English', 'Hindi', 'Marathi'] },
  { id: 'usr_karthik', name: 'Karthik Iyer', role: 'counsellor', team: 'team_ug', programmes: ['B.Tech CSE', 'BCA'], languages: ['English', 'Tamil', 'Telugu'] },
  { id: 'usr_neha', name: 'Neha Yadav', role: 'counsellor', team: 'team_ug', programmes: ['BBA', 'BCA'], languages: ['English', 'Hindi'] },
  { id: 'usr_gurpreet', name: 'Gurpreet Kaur', role: 'counsellor', team: 'team_ug', programmes: ['B.Com (Hons)', 'B.Des'], languages: ['English', 'Hindi', 'Punjabi'] },
  { id: 'usr_ritwik', name: 'Ritwik Bose', role: 'counsellor', team: 'team_pg', programmes: ['MBA', 'MCA'], languages: ['English', 'Hindi', 'Bengali'] },
  { id: 'usr_vikram', name: 'Vikram Rathore', role: 'counsellor', team: 'team_pg', programmes: ['MBA'], languages: ['English', 'Hindi'] },
  { id: 'usr_fatima', name: 'Fatima Ansari', role: 'counsellor', team: 'team_pg', programmes: ['MBA', 'MCA'], languages: ['English', 'Hindi', 'Urdu'] },
  { id: 'usr_joseph', name: 'Joseph Mathew', role: 'counsellor', team: 'team_pg', programmes: ['MCA'], languages: ['English', 'Malayalam', 'Tamil'] },
  { id: 'usr_divya', name: 'Divya Reddy', role: 'counsellor', team: 'team_pg', programmes: ['MBA', 'MCA'], languages: ['English', 'Telugu', 'Kannada'] },
  { id: 'usr_harsh', name: 'Harsh Vardhan', role: 'counsellor', team: 'team_pg', programmes: ['MBA'], languages: ['English', 'Hindi'] },
];

export const FIRST = [
  'Aarav', 'Aditya', 'Akash', 'Aman', 'Ankit', 'Arnav', 'Ayaan', 'Bhavesh', 'Deepak', 'Dev', 'Farhan', 'Gaurav', 'Harish', 'Ishaan', 'Jatin', 'Kabir', 'Kunal', 'Lokesh', 'Manish', 'Mohit',
  'Nikhil', 'Omkar', 'Parth', 'Pranav', 'Rehan', 'Rishabh', 'Sahil', 'Samuel', 'Shubham', 'Siddharth', 'Tanmay', 'Uday', 'Varun', 'Yash', 'Zaid',
  'Aditi', 'Aisha', 'Ananya', 'Anjali', 'Bhavna', 'Chitra', 'Diya', 'Esha', 'Gauri', 'Harleen', 'Ishita', 'Jhanvi', 'Kavya', 'Khushi', 'Lavanya', 'Mansi', 'Mary', 'Muskan', 'Nandini', 'Niharika',
  'Pallavi', 'Pooja', 'Radhika', 'Ria', 'Sakshi', 'Sana', 'Shreya', 'Simran', 'Swati', 'Tanvi', 'Trisha', 'Vaishnavi', 'Vidya', 'Yamini', 'Zoya',
];
export const LAST = [
  'Agarwal', 'Ahmed', 'Bansal', 'Banerjee', 'Bhat', 'Chauhan', 'Choudhary', 'Das', 'Desai', 'Dubey', 'Fernandes', 'Garg', 'Ghosh', 'Gill', 'Gupta', 'Hegde', 'Iyer', 'Jain', 'Jha', 'Joshi',
  'Kapoor', 'Khan', 'Kumar', 'Lal', 'Mahajan', 'Malhotra', 'Menon', 'Mishra', 'Mukherjee', 'Nair', 'Naik', 'Pandey', 'Patel', 'Patil', 'Pillai', 'Prasad', 'Qureshi', 'Rao', 'Reddy', 'Roy',
  'Saini', 'Sharma', 'Shetty', 'Singh', 'Sinha', 'Soni', 'Srivastava', 'Tiwari', 'Thomas', 'Verma', 'Yadav',
];

export const PLACES: [string, string][] = [
  ['Lucknow', 'Hindi'], ['Patna', 'Hindi'], ['Jaipur', 'Hindi'], ['Kanpur', 'Hindi'], ['Varanasi', 'Hindi'], ['Indore', 'Hindi'], ['Bhopal', 'Hindi'], ['Ranchi', 'Hindi'], ['Dehradun', 'Hindi'], ['Gurugram', 'Hindi'],
  ['Pune', 'Marathi'], ['Nagpur', 'Marathi'], ['Ahmedabad', 'English'], ['Chandigarh', 'Punjabi'], ['Ludhiana', 'Punjabi'], ['Kolkata', 'Bengali'], ['Guwahati', 'English'],
  ['Bengaluru', 'English'], ['Mysuru', 'Kannada'], ['Chennai', 'Tamil'], ['Coimbatore', 'Tamil'], ['Hyderabad', 'Telugu'], ['Vijayawada', 'Telugu'], ['Kochi', 'Malayalam'], ['Bhubaneswar', 'English'],
];

export const SOURCES: [string, number][] = [
  ['Google Ads', 22], ['Website', 20], ['Instagram', 16], ['Education fair', 12], ['WhatsApp', 11], ['Referral', 9], ['Walk-in', 6], ['Phone call', 4],
];

/** Each line is who speaks, then what they say. {f} is the student's first name, {p} the programme. */
export type Line = ['in' | 'out', string];
export const CHATS: Line[][] = [
  [['in', 'Hi, what is the total fee for {p}?'], ['out', 'Hi {f}, it is ₹1,45,000 a year for {p}, in four instalments. Shall I send the full breakup?'], ['in', 'Yes please. Any extra cost for exams?'], ['out', 'No, exam and library fees are included. Hostel is separate, ₹82,000 a year with meals.']],
  [['in', "Ma'am campus mein girls hostel hai kya?"], ['out', 'Haan {f}, campus ke andar hi hai aur har floor par warden hai. Video call par rooms dekhna chahogi?'], ['in', 'Haan, kal shaam ko theek rahega']],
  [['in', 'I got 91% in Class 11. Can I get a scholarship?'], ['out', 'That is a strong score, {f}. Above 90% in Class 12 you qualify for a 40% tuition waiver. Your Class 11 marks help us give a provisional letter.'], ['in', 'Great, how do I apply for it?'], ['out', 'I will mail you a one-page form today. It takes five minutes.']],
  [['in', 'मार्कशीट अभी नहीं मिली है, क्या बाद में दे सकते हैं?'], ['out', 'हाँ {f}, प्रोविजनल मार्कशीट से आवेदन हो जाएगा। असली कॉपी जुलाई तक दे सकते हैं।'], ['in', 'ठीक है, धन्यवाद']],
  [['in', 'How are the placements for {p}?'], ['out', 'Last year 8 in 10 students from {p} who sat for placements got an offer. I can connect you with one of them if you like.'], ['in', 'That would be helpful']],
  [['in', 'Is there an entrance test?'], ['out', 'No test for {p}. We look at your Class 12 marks and a short interview, which can be on video.'], ['in', 'ok good']],
  [['in', 'Can we visit the campus on Saturday? My parents want to come'], ['out', 'You are all welcome, {f}. Come by 11 am and I will meet you at reception and show you around.'], ['in', 'Thank you, we will be there']],
  [['in', 'Another college is offering me lower fees'], ['out', 'Worth comparing carefully, {f}. Ask them if hostel, exam and lab fees are included. Shall I send you our all-inclusive figure so you can compare the two?'], ['in', 'Yes send']],
  [['in', 'Admission ki last date kab hai?'], ['out', '{p} ke liye pehla round 31 January tak hai. Form bharne mein das minute lagte hain, main saath mein bharwa sakti hoon.'], ['in', 'Sunday ko bharte hain']],
  [['in', 'Do you accept education loans?'], ['out', 'Yes. We give you the admission letter and fee structure the bank needs, usually the same day.'], ['in', 'Ok I will ask my father']],
  [['in', 'What is the difference between {p} here and the regular one?'], ['out', 'The first two years are the same, {f}. From year three you pick a specialisation and do a six-month internship.'], ['in', 'Which specialisations?'], ['out', 'I will send you the list with last year\'s seats for each.']],
];

export const OPENERS = [
  'Interested in {p}. Please share the fee structure.', 'Want to know about admission in {p}', 'Please call me about {p}', 'Looking for {p} with hostel', 'Need details of scholarship for {p}', 'Is admission open for {p}?',
];

export const CALL_NOTES = [
  'Class 12 boards in February. Father decides on fees. Wants instalments.', 'Has an offer from another college. Comparing hostel cost.', 'Keen on the course, worried about distance from home.',
  'Asked about internships. Sent the placement report.', 'Mother will join the next call. Prefers evenings after 6.', 'Mathematics is weak. Asked if there is a bridge course.', 'Wants to visit before deciding. Free on Saturdays.',
  'Budget is tight. Explained the scholarship slab.', 'Friend already studies here. Very likely to join.', 'Checking eligibility after a gap year.',
];

export const EMAILS: [string, string, string][] = [
  ['Scholarship form', 'Dear team, please find my details for the scholarship form. Kindly confirm once received.', 'Hi {f}, we have everything we need. You will get the provisional letter in two working days.'],
  ['Fee structure for {p}', 'Hello, could you mail the detailed fee structure for {p}? My father wants to go through it.', 'Hi {f}, the all-inclusive fee for {p} is ₹1,45,000 a year. Hostel with meals is ₹82,000 more. There are no other charges.'],
  ['Documents for admission', 'Sir/Madam, which documents are needed for {p}? I have my Class 10 marksheet with me now.', 'Hi {f}, Class 10 and 12 marksheets, a photo and one ID are enough. Class 12 can follow in July.'],
];

export const FRESH: { channel: 'whatsapp' | 'sms' | 'email' | 'call'; text: string; programme?: string }[] = [
  { channel: 'whatsapp', text: 'Hello, I want to know about BBA admission. Hostel available?' },
  { channel: 'whatsapp', text: 'B.Tech CSE ki fees kitni hai?' },
  { channel: 'sms', text: 'Pls call me about MBA admission' },
  { channel: 'email', text: 'Hello, I am in Class 12 commerce and interested in B.Com (Hons). Could you share the fee and scholarship details?' },
  { channel: 'call', text: '' },
  { channel: 'whatsapp', text: 'Scholarship milegi kya? 88% hai Class 11 mein' },
];

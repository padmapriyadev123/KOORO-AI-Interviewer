# 🤖 KOORO – AI-Powered Mock Interviewer

KOORO is an AI-powered mock interview platform designed to help students and aspiring professionals prepare for technical, HR, and scenario-based interviews through an interactive 3D robot interviewer.

## 🌐 Live Demo

[Try KOORO AI Mock Interviewer](https://kooro-ai-interviewer.onrender.com)

## ✨ Features

- Interactive 3D AI robot interviewer.
- Technical, HR, and mixed interview rounds.
- Role-based interview preparation.
- Voice-based interview interaction.
- AI-powered question generation.
- Automated answer evaluation and feedback.
- Performance analysis covering technical knowledge, communication, and confidence.
- Webcam support for interactive interview sessions.
- Personalized improvement suggestions.

## 🛠️ Technologies Used

| Component | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| Backend | Node.js |
| AI Integration | Groq API |
| Voice Interaction | Browser Speech |
| Deployment | Render |

## ⚙️ Getting Started

### Prerequisites

- Node.js 18 or above
- Groq API key for AI-powered interviews

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/padmapriyadev123/KOORO-AI-Interviewer.git
   ```

2. Navigate to the project folder:

   ```bash
   cd KOORO-AI-Interviewer
   ```

3. Configure your environment variables using `.env.example`. Add your Groq API key privately.

4. Start the application:

   ```bash
   npm start
   ```

5. Open your browser:

   `http://localhost:3000`

### Demo Mode

To run the application without an AI API key:

```bash
npm run demo
```

## 📂 Project Structure

```text
KOORO-AI-Interviewer/
│
├── server.js
├── package.json
├── .env.example
├── .gitignore
│
└── public/
    ├── index.html
    ├── styles.css
    ├── app.js
    ├── avatar.js
    ├── proctor.js
    │
    └── kooro/
        ├── index.js
        ├── rig.js
        ├── motion.js
        ├── materials.js
        └── parts/
```

## 🎯 Project Objective

The main objective of KOORO is to provide an interactive interview preparation experience using AI, voice interaction, and a 3D virtual interviewer.

## 🚀 Deployment

The application is deployed using Render.

**Live URL:** https://kooro-ai-interviewer.onrender.com

## 👩‍💻 Developer

**Padmapriya K V**

Information Science and Engineering Student

## 📌 Feedback

Suggestions, feedback, and contributions are welcome!

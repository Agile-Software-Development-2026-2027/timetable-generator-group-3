import "bootstrap/dist/css/bootstrap.min.css";
import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/breezy/theme.css";
import "@fullcalendar/react/themes/breezy/palettes/rose.css";
import "./style.css";
import "./theme.css";
import "./tables.css";
import "./calendar.css";
import "./loading.css";
import { IBM_Plex_Mono } from "next/font/google";
import { AuthProvider } from "./components/auth-provider.jsx";

// Figures, times and room codes, set like a printed timetable.
const plexMono = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-mono" });

export const metadata = {
  title: "University of Calabria | Timetable Generator",
  description: "Set up University of Calabria degree programmes for timetable planning.",
};

export default function RootLayout({ children }) {
  return <html lang="en" className={plexMono.variable} suppressHydrationWarning><body><AuthProvider>{children}</AuthProvider></body></html>;
}

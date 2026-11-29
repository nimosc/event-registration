import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "מערכת רישום לאירועים",
  description: "מערכת לרישום אמנים לאירועים",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="he" dir="rtl">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased flex flex-col">
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white/80">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 text-xs sm:text-sm text-slate-600 text-center">
            המערכת נבנתה על ידי נועם שואר
          </div>
        </footer>
      </body>
    </html>
  );
}

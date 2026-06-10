export const metadata = {
  title: "Atlas — Build a World, Live",
  description: "A worldbuilding co-author on Foundry Hosted Agents + AG-UI",
};

import "./globals.css";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}

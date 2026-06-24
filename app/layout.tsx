import './globals.css'

export const metadata = {
  title: 'Odedimmi',
  description: 'Odedimmi project'
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="tr">
      <body>{children}</body>
    </html>
  )
}

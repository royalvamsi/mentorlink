import { Link } from 'react-router-dom'
import { ShieldCheck, FileText, Users, ArrowLeft } from 'lucide-react'

export default function LegalPage() {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col selection:bg-indigo-500 selection:text-white">
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-indigo-600 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to MentorLink</span>
          </Link>
          <span className="text-xs font-bold uppercase tracking-wider text-indigo-600">
            Pilot Governance & Policies
          </span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-8 w-full">
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-900 leading-relaxed">
          <strong>Draft Pilot Notice:</strong> These policy summaries describe MentorLink's actual data handling, security controls, and acceptable-use rules for the college pilot. They are a technical product baseline and require institutional legal review prior to public institutional launch.
        </div>

        <section id="privacy" className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-indigo-600">
            <ShieldCheck className="w-5 h-5" />
            <h1 className="text-xl font-extrabold text-slate-900">Draft Privacy Policy</h1>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            MentorLink collects account registration fields (name, email, role, bcrypt-hashed password) and voluntary profile fields (academic department, year, bio, skills, goals, and external portfolio links) to enable mentor discovery, scheduling, and campus mentorship workflows.
          </p>
          <ul className="list-disc pl-5 text-xs sm:text-sm text-slate-600 space-y-1.5">
            <li><strong>Private Email Protection:</strong> Your email address is never listed in mentor discovery, chat participant payloads, mentorship request lists, or booking API responses to other students or mentors. Only your own account view and platform administrators inspecting moderation/user governance records can see email addresses.</li>
            <li><strong>Communications & Files:</strong> Direct messages, session bookings, goals, and uploaded mentorship files remain scoped to conversation or mentorship participants and administrators handling moderation reports.</li>
            <li><strong>Account Deletion Requests:</strong> Users can submit or cancel an account deletion request from Profile settings. Administrative review disables active authentication tokens/sessions while preserving anonymized or integrity-critical audit records as documented in the platform retention policy.</li>
          </ul>
        </section>

        <section id="terms" className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-teal-600">
            <FileText className="w-5 h-5" />
            <h2 className="text-xl font-extrabold text-slate-900">Draft Terms of Use</h2>
          </div>
          <ul className="list-disc pl-5 text-xs sm:text-sm text-slate-600 space-y-1.5">
            <li>Users must register accurately as Junior, Senior, or Alumni participants; Administrator access is restricted strictly to authorized campus operators.</li>
            <li>MentorLink provides peer mentorship coordination and is not a substitute for official university academic advising, emergency medical/mental-health care, or legal counsel.</li>
            <li>Misuse of messaging, automated scraping, impersonation, or attempting unauthorized access across accounts may result in account suspension and session revocation.</li>
          </ul>
        </section>

        <section id="guidelines" className="bg-white border border-slate-200/80 rounded-3xl p-6 sm:p-8 shadow-xs space-y-3">
          <div className="flex items-center gap-2 text-amber-600">
            <Users className="w-5 h-5" />
            <h2 className="text-xl font-extrabold text-slate-900">Community Guidelines & Safety</h2>
          </div>
          <ul className="list-disc pl-5 text-xs sm:text-sm text-slate-600 space-y-1.5">
            <li><strong>Respectful Mentorship:</strong> Treat peers, seniors, alumni, and students respectfully across chat, scheduled sessions, and campus forum discussions.</li>
            <li><strong>Blocking & Reporting:</strong> Users can immediately block another user (cancelling pending requests, hiding discovery visibility, and blocking direct messages) and submit reports for moderation review.</li>
            <li><strong>Safe File Sharing:</strong> Do not upload executable code, confidential credentials, or copyrighted material you are not permitted to share.</li>
          </ul>
        </section>
      </main>
    </div>
  )
}

import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Mail, Send, User } from 'lucide-react';
import { api } from '../lib/api';
import type { EmployeeUser } from '../shared/types';

interface ContactUsViewProps {
  user?: EmployeeUser | null;
  onBack?: () => void;
}

export function ContactUsView({ user, onBack }: ContactUsViewProps) {
  const [fullName, setFullName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(
    user?.email && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(user.email) ? user.email : ''
  );
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const cleanName = fullName.trim();
    const cleanEmail = email.trim();
    const cleanSubject = subject.trim();
    const cleanMessage = message.trim();

    if (cleanName.length < 2) {
      setError('Please enter your Full Name (minimum 2 characters).');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setError('Please enter a valid Email Address.');
      return;
    }
    if (cleanSubject.length < 3) {
      setError('Please enter a Subject (minimum 3 characters).');
      return;
    }
    if (cleanMessage.length < 10) {
      setError('Please enter a detailed Message (minimum 10 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.sendContact({
        fullName: cleanName,
        email: cleanEmail,
        subject: cleanSubject,
        message: cleanMessage,
      });
      setSuccessMsg(
        res.message || 'Thank you! Your message has been submitted successfully. We will contact you soon.'
      );
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to submit your message. Check your internet connection and retry.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-[#0B1F3A]">Contact Us</h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Send a direct support request, bug report, or feature inquiry to the CUTTING PLANNER administrator team.
          </p>
        </div>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="h-10 px-4 border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold rounded-md inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
        {error && (
          <div
            role="alert"
            className="mb-5 p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {successMsg && (
          <div
            role="status"
            className="mb-5 p-4 rounded-md bg-teal-50 border border-teal-200 text-sm text-teal-900 flex items-start gap-2.5"
          >
            <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Message Submitted</div>
              <p className="text-xs text-teal-800 mt-0.5">{successMsg}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="contact-full-name"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Full Name *
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="contact-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full h-11 pl-9 pr-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="contact-email"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Email Address *
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="contact-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full h-11 pl-9 pr-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
                />
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="contact-subject"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Subject *
            </label>
            <input
              id="contact-subject"
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Stock Import Support, Access Request, or Report Feedback"
              className="w-full h-11 px-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
          </div>

          <div>
            <label
              htmlFor="contact-message"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Message *
            </label>
            <textarea
              id="contact-message"
              rows={5}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write your message, question, or issue details here..."
              className="w-full p-3 border border-slate-300 rounded-md text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600"
            />
          </div>

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              All fields are delivered directly to the CUTTING PLANNER administrator inbox.
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="h-11 px-6 bg-[#0B1F3A] hover:bg-[#132f57] text-white text-sm font-semibold rounded-md inline-flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-4 h-4 text-teal-400 shrink-0" />
              <span>{submitting ? 'Sending Message...' : 'Submit Message'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

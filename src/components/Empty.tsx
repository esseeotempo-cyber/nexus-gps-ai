import Link from "next/link";

export default function Empty({ title, text, href, label }: { title: string; text: string; href: string; label: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-edge px-6 py-10">
      <p className="text-xl font-bold">{title}</p>
      <p className="mt-1.5 mb-5 max-w-md text-muted">{text}</p>
      <Link href={href} className="btn-primary">
        {label}
      </Link>
    </div>
  );
}

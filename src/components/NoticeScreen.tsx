interface Props {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}

// 目的の画面を出せないときに、白い画面の代わりに出す案内
export default function NoticeScreen({ title, message, actionLabel, onAction }: Props) {
  return (
    <div role="alert" className="h-full flex flex-col items-center justify-center gap-4 p-6 text-center
                                 bg-bg-light text-slate-900 dark:bg-bg-dark dark:text-slate-100">
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="max-w-md text-sm text-slate-600 dark:text-slate-300">{message}</p>
      <button onClick={onAction}
        className="min-h-11 rounded-lg bg-primary px-5 text-sm font-bold text-white hover:bg-accent">
        {actionLabel}
      </button>
    </div>
  );
}

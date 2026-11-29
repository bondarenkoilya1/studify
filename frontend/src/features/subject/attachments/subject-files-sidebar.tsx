import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { File as FileIcon, FileText, Trash2 } from "lucide-react";

import { invalidateSubjectAttachments } from "@/entities/subject/model/invalidation";
import { UploadSubjectFile } from "@/features/subject/upload-file/upload-subject-file";
import {
  getGetSubjectQueryKey,
  useDeleteSubjectFile,
  useGetAttachmentQuota,
  type Subject,
  type SubjectFile,
} from "@/shared/api";
import { getRequestErrorMessage } from "@/shared/api/request-error-message";
import { Button } from "@/shared/ui/button";
import { ConfirmDeleteDialog } from "@/shared/ui/confirm-delete-dialog";
import { toast } from "@/shared/ui/sonner";
import { formatBytes, toAbsoluteUrl } from "@/shared/utils";

export function SubjectFilesSidebar({
  files,
  subjectId,
}: {
  files: SubjectFile[];
  subjectId: number;
}) {
  const queryClient = useQueryClient();
  const [selectedFile, setSelectedFile] = useState<SubjectFile | null>(null);
  const remove = useDeleteSubjectFile({
    mutation: {
      onSuccess: async (_, { fileId }) => {
        queryClient.setQueryData<Subject>(
          getGetSubjectQueryKey(subjectId),
          (subject) =>
            subject?.files
              ? {
                  ...subject,
                  files: subject.files.filter(({ id }) => id !== fileId),
                }
              : subject,
        );
        setSelectedFile(null);
        await invalidateSubjectAttachments(queryClient, subjectId);
        toast.success("Файл удалён");
      },
      onError: async (error) => {
        if (error.status === 404) {
          setSelectedFile(null);
          await invalidateSubjectAttachments(queryClient, subjectId);
        }
        toast.error(
          getRequestErrorMessage(error, "Не удалось удалить файл.", {
            missing: "Файл больше недоступен.",
          }),
        );
      },
    },
  });

  return (
    <aside
      aria-labelledby="subject-attachments"
      className="w-full shrink-0 lg:w-72"
    >
      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2
          id="subject-attachments"
          className="text-base font-semibold tracking-tight text-foreground"
        >
          Материалы курса
        </h2>
        <AttachmentQuota />
        <UploadSubjectFile subjectId={subjectId} />
        {files.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Файлов пока нет. Можно добавить PDF или TXT.
          </p>
        ) : (
          <ul className="mt-4 flex flex-col gap-2">
            {files.map((file) => {
              const isText =
                file.content_type.startsWith("text/plain") ||
                file.name.toLowerCase().endsWith(".txt");
              const Icon = isText ? FileText : FileIcon;
              const iconClass = isText
                ? "bg-blue-50 text-blue-500"
                : "bg-red-50 text-red-500";

              return (
                <li
                  key={file.id}
                  className="flex min-w-0 items-center gap-1 rounded-xl hover:bg-muted/50"
                >
                  <a
                    href={toAbsoluteUrl(file.url)}
                    target="_blank"
                    rel="noreferrer"
                    title={file.name}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-xl p-2 focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span
                      className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${iconClass}`}
                    >
                      <Icon size={19} aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">
                        {file.name}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {isText ? "TXT" : "PDF"} ·{" "}
                        {formatBytes(file.size_bytes)}
                      </span>
                    </span>
                  </a>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Удалить файл «${file.name}»`}
                    onClick={() => setSelectedFile(file)}
                    disabled={remove.isPending}
                    className="mr-1 size-10 shrink-0 text-muted-foreground hover:text-destructive"
                  >
                    <Trash2 aria-hidden="true" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {selectedFile && (
        <ConfirmDeleteDialog
          open
          onOpenChange={(open) => {
            if (!open && !remove.isPending) setSelectedFile(null);
          }}
          title="Удалить файл?"
          description={`«${selectedFile.name}» будет удалён из материалов курса.`}
          isPending={remove.isPending}
          onConfirm={() =>
            remove.mutate({ id: subjectId, fileId: selectedFile.id })
          }
        />
      )}
    </aside>
  );
}

function AttachmentQuota() {
  const quota = useGetAttachmentQuota();
  if (quota.isError) {
    return (
      <div className="mt-2 text-sm text-muted-foreground">
        <p role="status">Не удалось загрузить квоту аккаунта.</p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={quota.isFetching}
          onClick={() => void quota.refetch()}
        >
          Повторить
        </Button>
      </div>
    );
  }

  const usage = quota.data;
  return (
    <p className="mt-2 text-xs text-muted-foreground" role="status">
      {usage
        ? `Квота аккаунта: осталось ${Math.max(0, usage.max_files - usage.used_files)} из ${usage.max_files} файлов и ${formatBytes(Math.max(0, usage.max_bytes - usage.used_bytes))} из ${formatBytes(usage.max_bytes)}.`
        : "Проверяем квоту аккаунта…"}
    </p>
  );
}

package mail

import (
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	netmail "net/mail"
	"strings"
	"testing"
)

func TestPublicBrandInMailTemplates(t *testing.T) {
	const (
		brand = "По учёбе"
		app   = "https://example.test"
		email = "student@example.test"
		from  = "sender@example.test"
	)
	confirmLink := app + "/confirm?token=" + strings.Repeat("a", 64)
	resetLink := app + "/reset-password?token=" + strings.Repeat("b", 64)
	taskID := int64(29)

	for _, c := range []struct {
		name    string
		message message
		subject string
		must    []string
	}{
		{"confirmation", message{email, confirmationSubject, fmt.Sprintf(confirmationBody, confirmLink)}, brand + " · Подтвердите почту", []string{confirmLink, "не регистрировались"}},
		{"password reset", message{email, passwordResetSubject, fmt.Sprintf(passwordResetBody, resetLink)}, brand + " · Сброс пароля", []string{resetLink, "30 минут", "один раз"}},
		{"password changed", message{email, newPasswordSubject, newPasswordBody}, brand + " · Пароль изменён", []string{"новым паролем", "Если это сделали не вы"}},
		{"task reminder", studyReminderMessage(app, email, 31, &taskID, "Математика", "Решить задачи"), brand + " · Приближается срок сдачи задачи", []string{app + "/subjects/31?task=29", "Предмет: Математика", "Решить задачи"}},
		{"event reminder", studyReminderMessage(app, email, 31, nil, "История", ""), brand + " · Предстоит событие по предмету", []string{app + "/subjects/31?event=true", "История"}},
	} {
		t.Run(c.name, func(t *testing.T) {
			raw := buildMessage(from, c.message.Recipient, c.message.Subject, c.message.Body)
			parsed, err := netmail.ReadMessage(strings.NewReader(raw))
			if err != nil {
				t.Fatal(err)
			}
			sender, err := parsed.Header.AddressList("From")
			if err != nil || len(sender) != 1 || sender[0].Name != brand || sender[0].Address != from {
				t.Fatalf("unexpected sender: %v, %v", sender, err)
			}
			if parsed.Header.Get("To") != email {
				t.Fatal("recipient was changed")
			}
			subject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
			if err != nil || subject != c.subject {
				t.Fatalf("unexpected decoded subject: %q, %v", subject, err)
			}
			if parsed.Header.Get("Content-Type") != "text/plain; charset=UTF-8" || parsed.Header.Get("Content-Transfer-Encoding") != "quoted-printable" {
				t.Fatal("expected MIME-encoded UTF-8 text/plain")
			}
			body, err := io.ReadAll(quotedprintable.NewReader(parsed.Body))
			if err != nil || !strings.Contains(string(body), brand) {
				t.Fatalf("missing brand in decoded body: %v", err)
			}
			if strings.Contains(strings.ToLower(subject+string(body)), "studify") {
				t.Fatal("old brand leaked into new mail")
			}
			for _, want := range c.must {
				if !strings.Contains(string(body), want) {
					t.Errorf("missing decoded text or link: %q", want)
				}
			}
			// Mail bodies use 7-bit MIME transfer encoding; Cyrillic is
			// preserved in decoded output. Headers encode the display name.
			for _, r := range raw {
				if r > 127 {
					t.Fatal("raw SMTP message is not 7-bit safe")
				}
			}
		})
	}
}

func TestCanSerializeAlreadyEncodedQueuedSubject(t *testing.T) {
	// Outbox data from the earlier renderer may already use RFC 2047.
	const subject = "Предстоит событие по предмету"
	encoded := mime.QEncoding.Encode("UTF-8", subject)
	parsed, err := netmail.ReadMessage(strings.NewReader(buildMessage("sender@example.test", "student@example.test", encoded, "Body")))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
	if err != nil || decoded != subject {
		t.Fatalf("queued subject was corrupted: %q, %v", decoded, err)
	}
}

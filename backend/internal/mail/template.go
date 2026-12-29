package mail

import (
	"mime"
	"mime/quotedprintable"
	netmail "net/mail"
	"strings"
)

const (
	brandName           = "По учёбе"
	confirmationSubject = brandName + " · Подтвердите почту"
	confirmationBody    = `Здравствуйте!

При регистрации в сервисе «По учёбе» указан этот адрес электронной почты.

Подтвердите адрес, перейдя по ссылке:

%s

Если вы не регистрировались, просто проигнорируйте письмо.

Команда «По учёбе»
`

	passwordResetSubject = brandName + " · Сброс пароля"
	passwordResetBody    = `Здравствуйте!

Мы получили запрос на сброс пароля к вашему аккаунту в сервисе «По учёбе».

Если запрос отправили вы, задайте новый пароль по ссылке:

%s

Ссылка действует 30 минут. Её можно использовать только один раз.

Если вы не запрашивали сброс пароля, просто проигнорируйте письмо. Пароль останется прежним, пока ссылка не будет использована.

В целях безопасности никому не передавайте ссылку или пароль. Команда «По учёбе» никогда не просит прислать пароль.

Команда «По учёбе»
`

	newPasswordSubject = brandName + " · Пароль изменён"
	newPasswordBody    = `Здравствуйте!

Пароль к вашему аккаунту в сервисе «По учёбе» изменён.

Теперь вы можете входить с новым паролем.

Если это сделали не вы, как можно скорее восстановите пароль и при необходимости обратитесь в поддержку.

В целях безопасности никому не передавайте пароль.

Команда «По учёбе»
`
)

func buildMessage(sender, recipient, subject, body string) string {
	var b strings.Builder

	b.WriteString("From: " + (&netmail.Address{Name: brandName, Address: sender}).String() + "\r\n")
	b.WriteString("To: " + recipient + "\r\n")
	// RFC 2047 for the new Cyrillic subjects. Legacy queued subjects that
	// were already encoded are ASCII and remain unchanged.
	b.WriteString("Subject: " + mime.QEncoding.Encode("UTF-8", subject) + "\r\n")
	b.WriteString("MIME-Version: 1.0\r\n")
	b.WriteString("Content-Type: text/plain; charset=UTF-8\r\n")
	b.WriteString("Content-Transfer-Encoding: quoted-printable\r\n")
	b.WriteString("\r\n")

	// Quoted-printable preserves UTF-8 text and links without requiring
	// an SMTP server or relay to support 8-bit message bodies. The builder
	// never returns a write error.
	w := quotedprintable.NewWriter(&b)
	_, _ = w.Write([]byte(strings.ReplaceAll(body, "\n", "\r\n")))
	_ = w.Close()

	return b.String()
}

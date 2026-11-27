# Sign-in mail (D-023, D-036) through Amazon SES. Nothing exists while the domain is the
# placeholder. DNS records and leaving the SES sandbox are human steps (infra/README.md).
locals {
  email_enabled = var.email_domain != "ignis.example"
  email_from    = "no-reply@${var.email_domain}"
}

resource "aws_sesv2_email_identity" "sender" {
  count = local.email_enabled ? 1 : 0

  email_identity = var.email_domain
}

# The gateway sends sign-in links and the workers the export notice: from this one identity and
# address.
resource "aws_iam_role" "gateway_task" {
  name               = "${local.name}-${var.region}-gateway-task"
  assume_role_policy = local.ecs_assume_role
}

resource "aws_iam_role_policy" "gateway_email" {
  count = local.email_enabled ? 1 : 0

  name = "send-sign-in-mail"
  role = aws_iam_role.gateway_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "ses:SendEmail"
      Resource  = aws_sesv2_email_identity.sender[0].arn
      Condition = { StringEquals = { "ses:FromAddress" = local.email_from } }
    }]
  })
}

resource "aws_iam_role_policy" "workers_email" {
  count = local.email_enabled ? 1 : 0

  name = "send-export-notice"
  role = aws_iam_role.workers_task.id

  policy = aws_iam_role_policy.gateway_email[0].policy
}

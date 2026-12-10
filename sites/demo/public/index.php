<?php
declare(strict_types=1);

$phpVersion = phpversion();
$timestamp = gmdate('c');
$sapi = php_sapi_name();
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>FrankenPHP Demo Site</title>
  <style>
    body {
      font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
      background: #fafafc;
      color: #18181b;
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 1.5rem;
    }
    .card {
      background: #ffffff;
      border: 1px solid #e4e4e7;
      border-radius: 1rem;
      padding: 1.75rem;
      max-width: 28rem;
      width: 100%;
    }
    .badge {
      display: inline-block;
      background: #f5f3ff;
      border: 1px solid #ddd6fe;
      color: #6d28d9;
      font-size: 0.75rem;
      font-weight: 600;
      padding: 0.2rem 0.6rem;
      border-radius: 9999px;
      margin-bottom: 0.75rem;
    }
    h1 {
      font-size: 1.125rem;
      margin: 0 0 0.5rem 0;
    }
    dl {
      margin: 1rem 0 0 0;
      font-size: 0.875rem;
    }
    dt {
      color: #71717a;
      font-size: 0.75rem;
      margin-top: 0.75rem;
    }
    dd {
      margin: 0.2rem 0 0 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: #18181b;
    }
  </style>
</head>
<body>
  <main class="card">
    <span class="badge">FrankenPHP Active</span>
    <h1>Demo PHP Site</h1>
    <p style="margin: 0; font-size: 0.875rem; color: #71717a;">
      Served from <code style="font-family: ui-monospace, monospace;">/app/sites/demo/public/index.php</code>.
    </p>
    <dl>
      <dt>PHP Version</dt>
      <dd><?= htmlspecialchars($phpVersion, ENT_QUOTES, 'UTF-8') ?></dd>
      <dt>SAPI</dt>
      <dd><?= htmlspecialchars($sapi ?: 'unknown', ENT_QUOTES, 'UTF-8') ?></dd>
      <dt>Current UTC Timestamp</dt>
      <dd><?= htmlspecialchars($timestamp, ENT_QUOTES, 'UTF-8') ?></dd>
    </dl>
  </main>
</body>
</html>

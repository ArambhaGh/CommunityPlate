<?php
require_once __DIR__ . '/bootstrap.php';

// Credentials default to a stock XAMPP install. Override via environment variables or config/local.php.
if (!defined('DB_TYPE')) {
    $database_url = getenv('DATABASE_URL');

    if ($database_url) {
        $db_url = parse_url($database_url);

        if ($db_url === false || ($db_url['scheme'] ?? '') !== 'mysql') {
            throw new RuntimeException('Invalid MySQL DATABASE_URL configuration.');
        }

        define('DB_TYPE', 'mysql');
        define('DB_HOST', $db_url['host'] ?? 'localhost');
        define('DB_USER', rawurldecode($db_url['user'] ?? ''));
        define('DB_PASS', rawurldecode($db_url['pass'] ?? ''));
        define('DB_NAME', ltrim($db_url['path'] ?? '', '/'));
        define('DB_PORT', $db_url['port'] ?? 3306);
    } else {
        define('DB_TYPE', 'mysql');
        define('DB_HOST', getenv('DB_HOST') ?: 'localhost');
        define('DB_USER', getenv('DB_USER') ?: 'root');
        define('DB_PASS', getenv('DB_PASS') !== false ? getenv('DB_PASS') : '');
        define('DB_NAME', getenv('DB_NAME') ?: 'community_plate');
        define('DB_PORT', getenv('DB_PORT') ?: 3306);
    }
}

// One shared PDO connection per request.
function getDbConnection()
{
    static $conn = null;
    if ($conn !== null) {
        return $conn;
    }

    $options = [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ];

    try {
        if (DB_TYPE === 'pgsql') {
            $dsn = "pgsql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME;
            $conn = new PDO($dsn, DB_USER, DB_PASS, $options);
        } else {
            $dsn = "mysql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME . ";charset=utf8mb4";
            // Make NOW() agree with PHP's timezone.
            $options[PDO::MYSQL_ATTR_INIT_COMMAND] = "SET time_zone = '" . APP_DB_TZ_OFFSET . "'";
            $conn = new PDO($dsn, DB_USER, DB_PASS, $options);
        }
    } catch (PDOException $e) {
        // Log the real reason; never show connection details to visitors.
        error_log('Database connection failed: ' . $e->getMessage());
        http_response_code(500);
        exit('Service temporarily unavailable. Please try again later.');
    }

    if (DB_TYPE === 'mysql' && !defined('APP_SKIP_SCHEMA_CHECK')) {
        requireMigrationApplied($conn, APP_REQUIRED_MIGRATION);
    }

    return $conn;
}

// Helper function to execute prepared statements safely
function executePreparedQuery($conn, $sql, $params = [])
{
    try {
        $stmt = $conn->prepare($sql);
        $stmt->execute($params);
        return $stmt;
    } catch (PDOException $e) {
        error_log("Database error: " . $e->getMessage());
        return false;
    }
}

// Stops with a clear message if the database has not been migrated to the version this code expects.
function requireMigrationApplied($conn, $version)
{
    try {
        $stmt = $conn->prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
        $stmt->execute([$version]);
        if ($stmt->fetchColumn()) {
            return;
        }
    } catch (PDOException $e) {
        // schema_migrations missing entirely: treated as "not applied"
    }
    error_log("Database is behind: migration $version has not been applied. Run: php migrations/migrate.php");
    http_response_code(503);
    exit('The database needs an update. Administrator: run "php migrations/migrate.php" in the project folder.');
}

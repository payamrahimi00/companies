require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
    backupDatabase,
    closeDatabase,
    connectDatabase,
    databaseName
} = require('../database/mysql');

const destination = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(
        process.cwd(),
        'backups',
        `gasoil-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`
    );

async function uploadToS3(filePath) {
    const config = {
        ENDPOINT: process.env.ENDPOINT,
        BUCKET_NAME: process.env.BUCKET_NAME,
        ACCESS_KEY: process.env.ACCESS_KEY,
        SECRET_KEY: process.env.SECRET_KEY
    };
    const configuredValues = Object.values(config).filter(value => value && value.trim());
    if (configuredValues.length === 0) return null;

    const missingValues = Object.entries(config)
        .filter(([, value]) => !value || !value.trim())
        .map(([key]) => key);
    if (missingValues.length > 0) {
        throw new Error(`S3 configuration is incomplete. Set: ${missingValues.join(', ')}`);
    }

    const AWS = require('aws-sdk');
    const client = new AWS.S3({
        endpoint: config.ENDPOINT,
        region: 'default',
        accessKeyId: config.ACCESS_KEY,
        secretAccessKey: config.SECRET_KEY,
        s3ForcePathStyle: true,
        signatureVersion: 'v4'
    });
    const key = path.posix.join('backups', path.basename(filePath));

    await client.upload({
        Bucket: config.BUCKET_NAME,
        Key: key,
        Body: fs.createReadStream(filePath),
        ContentType: 'application/sql'
    }).promise();

    return key;
}

async function main() {
    try {
        await connectDatabase();
        await backupDatabase(destination);
        console.log(`MySQL SQL backup created: ${destination}`);
        console.log(`Source database: ${databaseName}`);
        let key;
        try {
            key = await uploadToS3(destination);
        } catch (error) {
            throw new Error(
                `Local SQL backup is available at ${destination}; S3 upload failed: ${error.message}`,
                { cause: error }
            );
        }
        if (key) {
            console.log(`S3 backup uploaded: s3://${process.env.BUCKET_NAME}/${key}`);
        } else {
            console.log('S3 upload skipped; optional S3 settings are not configured.');
        }
    } finally {
        await closeDatabase();
    }
}

main().catch(error => {
    console.error('MySQL backup failed:', error.message);
    process.exitCode = 1;
});

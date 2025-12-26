require('dotenv').config();
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder } = require('discord.js');
const { createAudioPlayer, createAudioResource, joinVoiceChannel, AudioPlayerStatus } = require('@discordjs/voice');
const ytdl = require('ytdl-core');

const token = process.env.DISCORD_TOKEN;

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
    ]
});

const commands = [
    new SlashCommandBuilder()
        .setName('play')
        .setDescription('Plays a song from YouTube.')
        .addStringOption(option =>
            option.setName('song')
                .setDescription('The URL of the YouTube video.')
                .setRequired(true)),
    new SlashCommandBuilder()
        .setName('skip')
        .setDescription('Skips the current song.'),
    new SlashCommandBuilder()
        .setName('stop')
        .setDescription('Stops the music and clears the queue.'),
].map(command => command.toJSON());

const rest = new REST({ version: '10' }).setToken(token);

const queue = new Map();

client.once('ready', async () => {
    console.log('Bot is ready!');
    try {
        if (!client.user) {
            console.error("Client user is not available.");
            return;
        }
        await rest.put(
            Routes.applicationCommands(client.user.id),
            { body: commands },
        );
        console.log('Successfully registered application commands.');
    } catch (error) {
        console.error(error);
    }
});

client.on('interactionCreate', async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const serverQueue = queue.get(interaction.guildId);

    const { commandName } = interaction;

    if (commandName === 'play') {
        if (!interaction.member || !interaction.member.voice || !interaction.member.voice.channel) {
            return interaction.reply('You need to be in a voice channel to play music!');
        }
        const voiceChannel = interaction.member.voice.channel;


        const songUrl = interaction.options.getString('song');
        if (!songUrl || !ytdl.validateURL(songUrl)) {
            return interaction.reply('Please provide a valid YouTube URL.');
        }

        let songInfo;
        try {
            songInfo = await ytdl.getInfo(songUrl);
        } catch (error) {
            console.error(error);
            return interaction.reply('Could not get song info. The video may be private, age-restricted, or otherwise unavailable.');
        }

        const song = {
            title: songInfo.videoDetails.title,
            url: songInfo.videoDetails.video_url,
        };

        if (!serverQueue) {
            const queueContruct = {
                textChannel: interaction.channel,
                voiceChannel: voiceChannel,
                connection: null,
                songs: [],
                player: createAudioPlayer(),
                playing: true,
            };

            queue.set(interaction.guildId, queueContruct);
            queueContruct.songs.push(song);

            try {
                const connection = joinVoiceChannel({
                    channelId: voiceChannel.id,
                    guildId: interaction.guildId,
                    adapterCreator: interaction.guild.voiceAdapterCreator,
                });
                queueContruct.connection = connection;
                play(interaction.guild, queueContruct.songs[0]);
                await interaction.reply(`Now playing: **${song.title}**`);
            } catch (err) {
                console.log(err);
                queue.delete(interaction.guildId);
                return interaction.reply('Could not join the voice channel.');
            }
        } else {
            serverQueue.songs.push(song);
            return interaction.reply(`**${song.title}** has been added to the queue!`);
        }
    } else if (commandName === 'skip') {
        if (!interaction.member || !interaction.member.voice || !interaction.member.voice.channel) {
            return interaction.reply('You have to be in a voice channel to stop the music!');
        }
        if (!serverQueue) {
            return interaction.reply('There is no song that I could skip!');
        }
        serverQueue.player.stop(); // This will trigger the 'idle' event, which plays the next song.
        await interaction.reply('Skipped the current song.');
    } else if (commandName === 'stop') {
        if (!interaction.member || !interaction.member.voice || !interaction.member.voice.channel) {
            return interaction.reply('You have to be in a voice channel to stop the music!');
        }
        if (!serverQueue) {
            return interaction.reply('There is nothing to stop!');
        }
        serverQueue.songs = [];
        serverQueue.player.stop(); // Stop the player
        if (serverQueue.connection) {
            serverQueue.connection.destroy(); // Destroy the connection
        }
        queue.delete(interaction.guildId); // Delete the queue
        await interaction.reply('Stopped the music and cleared the queue.');
    }
});

function play(guild, song) {
    const serverQueue = queue.get(guild.id);
    if (!song) {
        if (serverQueue && serverQueue.connection) {
            serverQueue.connection.destroy();
        }
        if (serverQueue) {
            queue.delete(guild.id);
        }
        return;
    }

    const stream = ytdl(song.url, { filter: 'audioonly' });
    const resource = createAudioResource(stream);

    serverQueue.player.play(resource);
    serverQueue.connection.subscribe(serverQueue.player);

    const idleListener = () => {
        serverQueue.songs.shift();
        play(guild, serverQueue.songs[0]);
    };

    // Only set one 'idle' listener
    serverQueue.player.off(AudioPlayerStatus.Idle, idleListener); // Remove previous listeners
    serverQueue.player.once(AudioPlayerStatus.Idle, idleListener); // Add a new one
}

client.login(token);